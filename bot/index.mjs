// 데바데 내전 투표 봇. 실행: npm start (bot/.env 필요, .env.example 참고)
//
// /내전  (운영자) 내전 시작 전에 선공 팀·후공 팀 4명씩을 킬러 하는 세트 순서대로 알려 준다. 봇이 기억한다.
// /끝    (누구나) 한 판이 끝났다는 신호. 봇이 그 판 생존자 4명과 킬러에게 DM을 보낸다.
//        생존자: 본인 뺀 생존자 1명 추천(익명). 킬러: 킬 수와 남은 발전기 수.
// /결과  (운영자) 오늘 결과 보기, 본인에게만 보임.
// /마감  (운영자) 덜 모였어도 판을 끝낸다.
//
// 비밀 유지: 추천 결과는 채널에 올리지 않는다. 마감되면 운영자 DM + bot/results/날짜.txt 에만 남긴다.
// 누가 누구를 찍었는지는 메모리에도 파일에도 남기지 않는다(poll.mjs).
// /연결  (운영자) 디스코드 사람 ↔ 사이트 명단 연결 (players.json 에 저장)
// 시험 모드(.env 에 TEST_MODE=1): 한 사람을 여러 칸에 넣을 수 있어 혼자서 끝까지 눌러 볼 수 있다. 사이트엔 안 올린다.
// 사이트 자동 기록(site.mjs): .env 에 사이트 비밀번호와 GitHub 토큰이 있으면 마감된 판을 바로 사이트에 올린다.

import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  Client,
  Events,
  GatewayIntentBits,
  MessageFlags,
  SlashCommandBuilder,
} from 'discord.js';
import { GAME_COUNT, Scrim, gameLabel } from './poll.mjs';
import { loadRoster, siteEnabled, uploadResult } from './site.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const { DISCORD_TOKEN, GUILD_ID, ORGANIZER_ID } = process.env;
const TEST_MODE = process.env.TEST_MODE === '1';
for (const [k, v] of Object.entries({ DISCORD_TOKEN, GUILD_ID, ORGANIZER_ID })) {
  if (!v) {
    console.error(`bot/.env 에 ${k} 가 없어요. .env.example 을 참고하세요.`);
    process.exit(1);
  }
}

// 디스코드 사용자 ID → 사이트 플레이어 ID(p01 …). /연결 로 채운다. 사이트 명단의 이름을 버튼에 쓴다.
const linksPath = join(here, 'players.json');
const links = existsSync(linksPath) ? JSON.parse(readFileSync(linksPath, 'utf8')) : {};
let roster = []; // 사이트 명단 [{id, name}]
const rosterName = (pid) => roster.find((p) => p.id === pid)?.name;
const AUTO = siteEnabled() && !TEST_MODE;

const ephemeral = MessageFlags.Ephemeral;
const statePath = join(here, 'state.json'); // 오늘 내전 명단만 저장 (투표 내용은 저장 안 함)

const today = () => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

let scrim = null;
if (existsSync(statePath)) {
  const s = JSON.parse(readFileSync(statePath, 'utf8'));
  if (s.date === today()) scrim = new Scrim(s.date, s.first, s.second);
}

const games = new Map(); // uid → { k, game } (버튼이 어느 판 것인지)
let uidSeq = 0;
let lastStart = 0;

const gameChoices = Array.from({ length: GAME_COUNT }, (_, k) => ({ name: gameLabel(k), value: k }));

const scrimCommand = new SlashCommandBuilder()
  .setName('내전')
  .setDescription('내전 시작 전: 팀원을 킬러 하는 세트 순서대로 넣어 주세요 (운영자만)');
for (const side of ['선공', '후공'])
  for (let n = 1; n <= 4; n++)
    scrimCommand.addUserOption((o) =>
      o.setName(`${side}${n}`).setDescription(`${side} 팀, ${n}세트에 킬러 할 사람`).setRequired(true));

const commands = [
  scrimCommand,
  new SlashCommandBuilder()
    .setName('끝')
    .setDescription('한 판이 끝났어요: 생존자·킬러에게 투표 DM 보내기')
    .addIntegerOption((o) =>
      o.setName('판').setDescription('비우면 다음 판. 재경기나 순서가 꼬였을 때만 고르세요').addChoices(...gameChoices)),
  new SlashCommandBuilder()
    .setName('연결')
    .setDescription('디스코드 사람을 사이트 명단과 연결해요 (운영자만)')
    .addUserOption((o) => o.setName('사람').setDescription('디스코드 사람').setRequired(true))
    .addStringOption((o) => o.setName('플레이어').setDescription('사이트 명단 이름').setRequired(true).setAutocomplete(true)),
  new SlashCommandBuilder().setName('결과').setDescription('오늘 결과 보기 (운영자만, 나만 보임)'),
  new SlashCommandBuilder()
    .setName('마감')
    .setDescription('덜 모였어도 판을 끝내요 (운영자만)')
    .addIntegerOption((o) => o.setName('판').setDescription('비우면 진행 중인 판 모두').addChoices(...gameChoices)),
].map((c) => c.toJSON());

// ---------- 화면 ----------

const btn = (id, label, style = ButtonStyle.Primary, disabled = false) =>
  new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setDisabled(disabled);

function channelText(game) {
  const s = game.survivors.map((p) => p.name).join(', ');
  const status = game.closed ? '마감' : `응답 ${game.answered}/5`;
  return `🎮 **${game.label}** 끝! 킬러 **${game.killer.name}**, 생존자 ${s}에게 DM을 보냈어요. · ${status}\n결과는 공개하지 않아요.`;
}

function survivorDm(uid, game, slot) {
  const row = new ActionRowBuilder().addComponents(
    game.survivors
      .map((p, t) => ({ p, t }))
      .filter(({ t }) => t !== slot)
      .map(({ p, t }) => btn(`v:${uid}:${slot}:${t}`, p.name)),
  );
  return {
    content:
      `🗳️ **${game.label}** 끝! 이번 판 생존자 중에서 가장 잘한 1명을 골라 주세요.\n` +
      '본인은 뺐어요. 익명이고 결과는 공개하지 않아요. 한 번 누르면 바꿀 수 없어요.',
    components: [row],
  };
}

function killerDm(uid, game) {
  const pick = (field, n) => (game[field] === n ? ButtonStyle.Success : ButtonStyle.Secondary);
  const kills = new ActionRowBuilder().addComponents(
    [0, 1, 2, 3, 4].map((n) => btn(`k:${uid}:kills:${n}`, `${n}킬`, pick('kills', n), game.closed)));
  const gens = [[0, 1, 2], [3, 4, 5]].map((ns) =>
    new ActionRowBuilder().addComponents(
      ns.map((n) => btn(`k:${uid}:gensLeft:${n}`, `발전기 ${n}개 남음`, pick('gensLeft', n), game.closed))));
  const show = (v, unit) => (v === undefined ? '아직 안 고름' : `${v}${unit}`);
  const done = game.kills !== undefined && game.gensLeft !== undefined;
  return {
    content:
      `🔪 **${game.label}** 끝! 킬러 결과를 눌러 주세요.\n` +
      `킬 수: **${show(game.kills, '킬')}** · 남은 발전기: **${show(game.gensLeft, '개')}** (다 돌았으면 0)\n` +
      (game.closed ? '마감됐어요.' : done ? '입력 완료! 마감 전까지는 다시 눌러 고칠 수 있어요.' : ''),
    components: [kills, ...gens],
  };
}

// ---------- 동작 ----------

async function finish(client, game) {
  const line = game.summary();
  const dir = join(here, 'results');
  mkdirSync(dir, { recursive: true });
  appendFileSync(join(dir, `${scrim?.date ?? today()}.txt`), line + '\n');
  let note = '';
  if (AUTO) {
    try {
      await uploadResult(siteEntry(game));
      const missing = [game.killer, ...game.survivors].filter((p) => !p.player).map((p) => p.name);
      note = missing.length
        ? `\n⚠️ 사이트에 올렸지만 명단과 연결 안 된 사람(${[...new Set(missing)].join(', ')})은 빠져요. \`/연결\` 후 \`/끝 판:${game.label}\`로 다시 하거나 Claude에게 알려 주세요.`
        : '\n✅ 사이트에 자동 기록했어요. (그 판이 사이트에 기록되면 같이 보여요)';
    } catch (e) {
      console.error('사이트 기록 실패:', e.message);
      note = `\n⚠️ 사이트 자동 기록 실패: ${e.message.slice(0, 150)}\n이 줄을 Claude에게 보내 주세요.`;
    }
  } else if (TEST_MODE) note = '\n(시험 모드라 사이트에는 안 올렸어요)';
  try {
    const organizer = await client.users.fetch(ORGANIZER_ID);
    await organizer.send(`[${scrim?.date ?? today()}] ${line}${note}`);
  } catch (e) {
    console.error('운영자 DM 실패 (results 파일에는 저장됨):', e.message);
  }
  await game.message?.edit({ content: channelText(game) }).catch(() => {});
  console.log(`${game.label} 마감 (결과는 results 파일과 운영자 DM에만)`);
}

function siteEntry(game) {
  return {
    date: scrim.date, set: game.set, side: game.side,
    killer: game.killer.player ?? null,
    survivors: game.survivors.map((p, i) => ({ player: p.player ?? null, votes: game.counts[i] })),
    voted: game.votedSlots.size,
    kills: game.kills ?? null,
    gensLeft: game.gensLeft ?? null,
  };
}

async function startGame(i, k) {
  const game = scrim.start(k);
  const uid = String(++uidSeq);
  games.set(uid, { k, game });
  lastStart = Date.now();
  const failed = [];
  const send = async (person, payload) => {
    try {
      const user = await i.client.users.fetch(person.id);
      await user.send(payload);
    } catch {
      failed.push(person.name);
    }
  };
  await i.deferReply();
  await send(game.killer, killerDm(uid, game));
  for (let slot = 0; slot < 4; slot++) await send(game.survivors[slot], survivorDm(uid, game, slot));
  const warn = failed.length
    ? `\n⚠️ ${[...new Set(failed)].join(', ')}님에게 DM을 못 보냈어요. 서버 이름 → 개인정보 보호 설정에서 'DM 허용'을 켜고 \`/끝 판:${game.label}\`으로 다시 보내 주세요.`
    : '';
  game.message = await i.editReply({ content: channelText(game) + warn });
}

function unlinkedWarn(people) {
  if (!AUTO) return '';
  const miss = [...new Set(people.filter((p) => !p.player).map((p) => p.name))];
  return miss.length ? `\n⚠️ 사이트 명단과 연결 안 된 사람: ${miss.join(', ')} → \`/연결\`로 연결하고 \`/내전\`을 다시 입력해 주세요.` : '';
}

async function memberName(i, n) {
  const user = i.options.getUser(n);
  const member = i.options.getMember(n);
  const player = links[user.id];
  const name = rosterName(player) ?? member?.displayName ?? user.globalName ?? user.username;
  // 시험 모드에선 한 사람이 여러 칸이라 칸 이름을 붙여 구분한다
  return { id: user.id, name: TEST_MODE ? `${name}(${n})` : name, player, bot: user.bot };
}

const client = new Client({ intents: [GatewayIntentBits.Guilds] });

client.once(Events.ClientReady, async (c) => {
  const guild = await c.guilds.fetch(GUILD_ID);
  await guild.commands.set(commands);
  console.log(`${c.user.tag} 로그인. ${guild.name} 서버에 명령어 등록 완료.${TEST_MODE ? ' (시험 모드)' : ''}`);
  if (scrim) console.log('오늘 내전 명단을 불러왔어요.');
  if (siteEnabled()) {
    try {
      roster = await loadRoster();
      console.log(`사이트 명단 ${roster.length}명 불러옴.${AUTO ? ' 마감된 판은 사이트에 자동 기록해요.' : ''}`);
    } catch (e) {
      console.error('사이트 명단을 못 불러왔어요 (비밀번호나 GitHub 토큰 확인):', e.message);
    }
  } else console.log('사이트 자동 기록 꺼짐 (.env 에 DBD_SCRIM_PASSWORD, GITHUB_TOKEN 없음).');
});

client.on(Events.InteractionCreate, async (i) => {
  try {
    if (i.isChatInputCommand()) {
      const organizerOnly = ['내전', '결과', '마감', '연결'].includes(i.commandName);
      if (organizerOnly && i.user.id !== ORGANIZER_ID)
        return i.reply({ content: '운영자만 쓸 수 있어요.', flags: ephemeral });

      if (i.commandName === '내전') {
        const first = [], second = [];
        for (let n = 1; n <= 4; n++) {
          first.push(await memberName(i, `선공${n}`));
          second.push(await memberName(i, `후공${n}`));
        }
        const all = [...first, ...second];
        if (all.some((p) => p.bot)) return i.reply({ content: '봇은 넣을 수 없어요.', flags: ephemeral });
        if (!TEST_MODE && new Set(all.map((p) => p.id)).size !== 8)
          return i.reply({ content: '8명을 서로 다르게 넣어 주세요.', flags: ephemeral });
        const strip = (ps) => ps.map(({ id, name, player }) => ({ id, name, player }));
        scrim = new Scrim(today(), strip(first), strip(second));
        games.clear();
        writeFileSync(statePath, JSON.stringify({ date: scrim.date, first: scrim.first, second: scrim.second }, null, 2));
        const lines = Array.from({ length: GAME_COUNT }, (_, k) => {
          const { killer } = scrim.lineup(k);
          return `${gameLabel(k)}: 킬러 ${killer.name}`;
        });
        return i.reply(
          `📋 **${scrim.date} 내전** 명단을 기억했어요.${TEST_MODE ? ' (시험 모드)' : ''}\n` +
          `선공 팀: ${scrim.first.map((p) => p.name).join(', ')}\n후공 팀: ${scrim.second.map((p) => p.name).join(', ')}\n` +
          lines.join('\n') + '\n판이 끝날 때마다 `/끝`을 입력해 주세요.' + unlinkedWarn(all));
      }

      if (i.commandName === '연결') {
        const user = i.options.getUser('사람');
        const q = i.options.getString('플레이어');
        const p = roster.find((x) => x.id === q || x.name === q);
        if (!p) return i.reply({ content: roster.length ? `사이트 명단에 "${q}"이(가) 없어요. 목록에서 골라 주세요.` : '사이트 명단을 못 불러왔어요. .env 의 비밀번호와 GitHub 토큰을 확인해 주세요.', flags: ephemeral });
        links[user.id] = p.id;
        writeFileSync(linksPath, JSON.stringify(links, null, 2));
        return i.reply({ content: `${user} = ${p.name} 연결했어요. (\`/내전\`을 다시 입력하면 반영돼요)`, flags: ephemeral });
      }

      if (i.commandName === '끝') {
        if (!scrim) return i.reply({ content: '오늘 내전 명단이 없어요. 운영자가 먼저 `/내전`을 입력해 주세요.', flags: ephemeral });
        const chosen = i.options.getInteger('판');
        const k = chosen ?? scrim.nextGame();
        if (k === -1) return i.reply({ content: '8판을 다 했어요. 재경기라면 `판`을 골라 주세요.', flags: ephemeral });
        if (chosen === null && Date.now() - lastStart < 60_000)
          return i.reply({ content: '방금 다른 사람이 `/끝`을 눌렀어요. 정말 다음 판이 끝났다면 `판`을 골라 주세요.', flags: ephemeral });
        return startGame(i, k);
      }

      if (i.commandName === '결과') {
        const list = scrim ? [...scrim.games.entries()].sort((a, b) => a[0] - b[0]).map(([, g]) => (g.closed ? '' : '(진행 중) ') + g.summary()) : [];
        return i.reply({
          content: list.length ? list.join('\n') : '오늘 결과가 없어요. (봇을 다시 켰다면 마감된 결과는 bot/results 파일에 있어요)',
          flags: ephemeral,
        });
      }

      if (i.commandName === '마감') {
        const k = i.options.getInteger('판');
        const open = scrim ? [...scrim.games.entries()].filter(([kk, g]) => !g.closed && (k === null || kk === k)).map(([, g]) => g) : [];
        if (!open.length) return i.reply({ content: '진행 중인 판이 없어요.', flags: ephemeral });
        await i.reply({ content: `${open.map((g) => g.label).join(', ')} 마감했어요. 결과는 DM으로 보냈어요.`, flags: ephemeral });
        for (const g of open) {
          g.close();
          await finish(client, g);
        }
      }
      return;
    }

    if (i.isAutocomplete()) {
      const q = i.options.getFocused().trim();
      return i.respond(roster.filter((p) => p.name.includes(q)).slice(0, 25).map((p) => ({ name: p.name, value: p.id })));
    }

    if (i.isButton()) {
      const [kind, uid, a, b] = i.customId.split(':');
      const entry = games.get(uid);
      if (!entry || scrim?.games.get(entry.k) !== entry.game)
        return i.reply({ content: '이 판은 이미 끝났거나, 다시 보내졌거나, 봇이 다시 켜졌어요.' });
      const { game } = entry;

      if (kind === 'v') {
        const slot = Number(a);
        if (game.survivors[slot]?.id !== i.user.id) return i.reply({ content: '이 투표는 다른 사람 거예요.' });
        const r = game.vote(slot, Number(b));
        if (r !== 'ok')
          return i.reply({ content: { closed: '이미 마감됐어요.', self: '본인은 뽑을 수 없어요.', already: '이미 투표했어요.', bad: '잘못된 버튼이에요.' }[r] });
        await i.update({ content: `✅ **${game.label}** 투표 완료. 고마워요!`, components: [] });
      } else if (kind === 'k') {
        if (game.killer.id !== i.user.id) return i.reply({ content: '이 판 킬러만 누를 수 있어요.' });
        const r = game.report(a, Number(b));
        if (r !== 'ok') return i.reply({ content: r === 'closed' ? '이미 마감됐어요.' : '잘못된 버튼이에요.' });
        await i.update(killerDm(uid, game));
      } else return;

      await game.message?.edit({ content: channelText(game) }).catch(() => {});
      if (game.closed) await finish(client, game);
    }
  } catch (e) {
    console.error(e);
    if (i.isRepliable() && !i.replied && !i.deferred) await i.reply({ content: '오류가 났어요.', flags: ephemeral }).catch(() => {});
  }
});

client.login(DISCORD_TOKEN);
