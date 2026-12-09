// 데바데 내전 봇. 실행: npm start (bot/.env 필요, .env.example 참고)
//
// 봇 채널에 버튼 패널을 하나 두고 모든 걸 버튼으로 한다. 패널은 운영자가 그 채널에서 /패널 을 입력해 올린다.
// 내전 시작: 아무나 누를 수 있지만, 한 사람이 누르면 그 내전이 끝날 때까지 그 사람(시작한 사람)과 운영자만 다시 누를 수 있다.
// 운영진: 내전 시작 때 고른 사람들(그 내전 동안만). 경기 종료·재경기는 운영자·시작한 사람·운영진, 나머지는 운영자만.
//   내전 시작   (운영자) 사이트 명단에서 선공 팀·후공 팀을 세트별 킬러 순서대로 고른다 → 1세트 선공부터 시작
//   경기 종료   (운영진) 지금 판이 끝났다는 신호. 그 판 생존자 4명과 킬러에게 DM을 보낸다.
//               생존자: 본인 뺀 생존자 1명 추천(익명). 킬러: 킬 수와 남은 발전기 수.
//   재경기      (운영자) 방금 판을 다시 한다. 앞의 투표는 무효.
//   결과 보기   (운영자) 오늘 결과, 본인에게만 보임.
//   플레이어 연결 (운영자) 디스코드 사람 ↔ 사이트 명단 (players.json 에 저장, 한 번만)
//   내전 종료   (운영자) 오늘 결과를 모두 사이트에 올리고 끝낸다.
//
// 비밀 유지: 추천 결과는 채널에 올리지 않는다. 판이 마감되면 운영자 DM + bot/results/날짜.txt 에만 남긴다.
// 누가 누구를 찍었는지는 메모리에도 파일에도 남기지 않는다(poll.mjs). 사이트에는 암호화해서 올린다(site.mjs).
// 진행 그림: 패널 아래에 세트별 킬러·상태·킬 수·점수 그림을 붙인다(progress.mjs). 추천 표는 안 넣는다.
// 결과창 캡처: 판 DM에 사진을 보내면 bot/screenshots/날짜/ 에 판별로 모은다. 내전이 끝나면 그 폴더를 Claude에게 올린다.
// 시험 모드(.env 에 TEST_MODE=1): 한 사람을 여러 칸에 넣을 수 있어 혼자서 끝까지 눌러 볼 수 있다. 사이트엔 안 올린다.

import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
  ModalBuilder,
  Partials,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
  UserSelectMenuBuilder,
} from 'discord.js';
import { GAME_COUNT, Scrim, gameInfo, gameLabel } from './poll.mjs';
import { loadRoster, siteEnabled, uploadResults } from './site.mjs';
import { renderProgress } from './progress.mjs';
import { ALIASES, KILLERS } from './killers.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const { DISCORD_TOKEN, GUILD_ID, ORGANIZER_ID } = process.env;
const TEST_MODE = process.env.TEST_MODE === '1';
for (const [k, v] of Object.entries({ DISCORD_TOKEN, GUILD_ID, ORGANIZER_ID })) {
  if (!v) {
    console.error(`bot/.env 에 ${k} 가 없어요. .env.example 을 참고하세요.`);
    process.exit(1);
  }
}
const AUTO = siteEnabled() && !TEST_MODE;
const ephemeral = MessageFlags.Ephemeral;

const file = (name) => join(here, name);
const readJson = (name, fallback) => (existsSync(file(name)) ? JSON.parse(readFileSync(file(name), 'utf8')) : fallback);
const writeJson = (name, v) => writeFileSync(file(name), JSON.stringify(v, null, 2));

const today = () => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

// 디스코드 사용자 ID → 사이트 플레이어 ID(p01 …)
const links = readJson('players.json', {});
let roster = []; // 사이트 명단 [{id, name}]
const rosterName = (pid) => roster.find((p) => p.id === pid)?.name;
const discordOf = (pid) => Object.keys(links).find((d) => links[d] === pid);

// 패널 위치 { channelId, messageId }
let panel = readJson('panel.json', null);

// 오늘 내전: 명단 + 마감된 판 결과(표 수만). 봇을 다시 켜도 이어진다.
let scrim = null;
let done = []; // 사이트에 올릴 마감된 판들
{
  const s = readJson('state.json', null);
  if (s?.date === today()) {
    scrim = new Scrim(s.date, s.first, s.second);
    done = s.done ?? [];
    scrim.started = new Set(s.started ?? []);
    scrim.managers = s.managers ?? [];
    scrim.pending = s.pending ?? false;
    scrim.confirm = s.confirm ?? {};
    scrim.token = s.token ?? 'x';
    scrim.starter = s.starter ?? null;
  }
}
const saveState = () =>
  scrim && writeJson('state.json', { date: scrim.date, first: scrim.first, second: scrim.second, started: [...startedSet()], managers: scrim.managers ?? [], pending: !!scrim.pending, confirm: scrim.confirm ?? {}, token: scrim.token, starter: scrim.starter ?? null, done });
const startedSet = () => new Set([...(scrim?.started ?? []), ...(scrim?.games.keys() ?? [])]);
const nextGame = () => {
  const s = startedSet();
  for (let k = 0; k < GAME_COUNT; k++) if (!s.has(k)) return k;
  return -1;
};
const lastGame = () => Math.max(-1, ...startedSet());

const games = new Map(); // 버튼 uid → { k, game }
let uidSeq = 0;
let lastStart = 0;

// ---------- 화면 ----------

const btn = (id, label, style = ButtonStyle.Secondary, disabled = false) =>
  new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setDisabled(disabled);
const row = (...cs) => new ActionRowBuilder().addComponents(...cs);
const names = (ps) => ps.map((p) => p.name).join(', ');

// 채널 안내 문구는 잠깐 보여 주고 지운다 (채널에는 패널만 남게). 진행 상황은 패널에 나온다.
const FLASH_MS = 30_000;
async function flash(client, channelId, content, ms = FLASH_MS) {
  try {
    const ch = await client.channels.fetch(channelId);
    const m = await ch.send({ content, allowedMentions: { parse: [] } });
    setTimeout(() => m.delete().catch(() => {}), ms);
  } catch (e) {
    console.error('안내 문구 실패:', e.message);
  }
}

function panelPayload() {
  let status;
  if (!scrim) status = startLock && !lockExpired() ? `⏳ <@${startLock.id}>님이 내전을 준비하고 있어요.` : '진행 중인 내전이 없어요. **내전 시작**을 눌러 주세요. (누구나, 먼저 누른 사람이 진행)';
  else if (scrim.pending) {
    const by = (st) => slots().filter((x) => (scrim.confirm[x.key] ?? 'wait') === st).map((x) => x.p.name);
    const yes = by('yes'), no = by('no'), wait = by('wait');
    status =
      `📋 **${scrim.date} 내전** 참여 확인 중 (${yes.length}/8)${TEST_MODE ? ' (시험 모드)' : ''}\n` +
      (yes.length ? `✅ ${yes.join(', ')}\n` : '') + (wait.length ? `⏳ ${wait.join(', ')}\n` : '') +
      (no.length ? `❌ 불참: ${no.join(', ')} → 시작한 사람이 **내전 시작**으로 명단을 바꿔 주세요.\n` : '') +
      '8명 모두 참여를 누르면 1세트 선공부터 시작해요.';
  } else {
    const k = nextGame();
    const next = k === -1 ? '8판을 다 했어요. 운영자가 **내전 종료**를 눌러 주세요.' : `지금 판: **${gameLabel(k)}** (킬러 ${scrim.lineup(k).killer.name}) → 끝나면 **경기 종료** · 🎥 관전 캡처 ${specMark(k)}`;
    const open = [...scrim.games.values()].filter((g) => !g.closed).map((g) => `🗳️ ${g.label} 투표 중 · 응답 ${g.answered}/5`);
    status = `📋 **${scrim.date} 내전** 진행 중${TEST_MODE ? ' (시험 모드)' : ''}\n선공 팀: ${names(scrim.first)}\n후공 팀: ${names(scrim.second)}\n${[...open, next].join('\n')}${shotLines()}`;
  }
  return {
    content: `🎮 **데바데 내전 봇**\n${status}\n-# ${scrim?.starter ? `내전 시작: <@${scrim.starter}> · ` : ''}경기 종료·재경기는 운영자${scrim?.starter && scrim.starter !== ORGANIZER_ID ? '·시작한 사람' : ''}${scrim?.managers?.length ? `·운영진(${scrim.managers.map((m) => `<@${m}>`).join(', ')})` : ''}만 누를 수 있어요.`,
    allowedMentions: { parse: [] },
    components: [
      row(
        btn('p:start', '내전 시작', ButtonStyle.Primary),
        btn('p:end', '경기 종료', ButtonStyle.Success, !scrim || !!scrim.pending || nextGame() === -1),
        btn('p:replay', '재경기', ButtonStyle.Secondary, !scrim || !!scrim.pending || lastGame() === -1),
        ...(scrim?.pending ? [btn('p:forcestart', '확인 없이 시작')] : []),
      ),
      row(
        btn('p:results', '결과 보기'),
        btn('p:link', '플레이어 연결'),
        btn('p:managers', '운영진', ButtonStyle.Secondary, !scrim),
        btn('p:stop', '내전 종료', ButtonStyle.Danger, !scrim),
      ),
    ],
  };
}

// 패널 + 진행 상황 그림 (내전이 없으면 그림 없음)
async function panelWithImage() {
  const img = scrim ? await renderProgress(scrim, startedSet(), nextGame()) : null;
  return { ...panelPayload(), files: img ? [{ attachment: img, name: 'progress.png' }] : [], attachments: [] };
}

async function refreshPanel(client) {
  if (!panel) return;
  try {
    const ch = await client.channels.fetch(panel.channelId);
    const msg = await ch.messages.fetch(panel.messageId);
    await msg.edit(await panelWithImage());
  } catch (e) {
    console.error('패널을 못 고쳤어요 (/패널 로 다시 올려 주세요):', e.message);
  }
}

// 참여 확인: 칸(선공1~4, 후공1~4)마다 따로 묻는다 (시험 모드에선 한 사람이 여러 칸)
const slots = () => [
  ...scrim.first.map((p, n) => ({ key: `first:${n}`, p, label: `선공 팀 · ${n + 1}세트 킬러` })),
  ...scrim.second.map((p, n) => ({ key: `second:${n}`, p, label: `후공 팀 · ${n + 1}세트 킬러` })),
];

function confirmDm(slot) {
  const ans = scrim.confirm[slot.key];
  return {
    content:
      `📋 **${scrim.date} 데바데 내전**에 **${slot.label}**로 들어가 있어요. 참여하시나요?\n` +
      `선공 팀: ${names(scrim.first)}\n후공 팀: ${names(scrim.second)}` +
      (ans === 'yes' ? '\n✅ 참여로 답했어요. 시작 전까지는 바꿀 수 있어요.' : ans === 'no' ? '\n❌ 불참으로 답했어요. 시작 전까지는 바꿀 수 있어요.' : ''),
    components: [
      row(
        btn(`c:${scrim.token}:${slot.key}:yes`, '참여', ans === 'yes' ? ButtonStyle.Success : ButtonStyle.Secondary),
        btn(`c:${scrim.token}:${slot.key}:no`, '불참', ans === 'no' ? ButtonStyle.Danger : ButtonStyle.Secondary),
      ),
    ],
  };
}

async function askConfirm(client) {
  const failed = [];
  for (const slot of slots()) {
    try {
      await (await client.users.fetch(slot.p.id)).send(confirmDm(slot));
    } catch {
      failed.push(slot.p.name);
    }
  }
  return failed;
}

async function activate(client) {
  scrim.pending = false;
  saveState();
  const lines = Array.from({ length: GAME_COUNT }, (_, k) => `${gameLabel(k)}: 킬러 ${scrim.lineup(k).killer.name}`);
  if (panel)
    await flash(client, panel.channelId,
      `📋 **${scrim.date} 내전** 시작!${TEST_MODE ? ' (시험 모드)' : ''}\n선공 팀: ${names(scrim.first)}\n후공 팀: ${names(scrim.second)}\n` +
      lines.join('\n') + (scrim.managers.length ? `\n운영진: ${scrim.managers.map((m) => `<@${m}>`).join(', ')}` : '') +
      '\n판이 끝날 때마다 운영진이 패널의 **경기 종료**를 눌러 주세요.', 60_000);
  await refreshPanel(client);
  await notifySpectator(client, nextGame());
}

function channelText(game) {
  return `🎮 **${game.label}** 끝! 킬러 **${game.killer.name}**, 생존자 ${names(game.survivors)}에게 DM을 보냈어요. 결과는 공개하지 않아요.`;
}

const SHOT_HINT = '📸 결과창(점수판) 캡처는 이 DM에 사진으로 보내 주세요. 블러드포인트는 킬러 결과창으로 기록해요.';
const SURV_HINT = '📸 **본인 결과창**(목표·생존·이타심·대담함 블러드포인트가 보이는 화면)을 캡처해서 이 DM에 사진으로 보내 주세요. 본인 화면에서만 보여서 꼭 직접 보내야 해요.';

// 관전 캡처 (2026-12-09 사용자 결정): 같은 팀이 킬러인 판은 그 팀의 4세트 킬러가 관전한다(4세트는 같은 팀 1세트 킬러).
// 관전하는 사람이 게임 중에 정보창(맵·모두의 세팅)을 캡처해 봇 DM으로 보낸다. scrim.specShots[k] = 'sent'
function spectatorOf(k) {
  const { set, side } = gameInfo(k);
  const team = side === '선공' ? scrim.first : scrim.second;
  return set < 4 ? team[3] : team[0];
}
async function notifySpectator(client, k) {
  if (k === -1) return;
  const p = spectatorOf(k);
  try {
    await (await client.users.fetch(p.id)).send(
      `🎥 **${gameLabel(k)}** (킬러 ${scrim.lineup(k).killer.name}) 관전하실 차례예요.\n` +
      '게임 중에 **Tab 키 정보창**(모두의 퍽·아이템·애드온과 맨 아래 맵 이름이 보이는 화면)을 캡처해서 이 DM에 사진으로 보내 주세요.');
  } catch {
    if (panel) await flash(client, panel.channelId, `⚠️ ${p.name}님에게 관전 캡처 안내 DM을 못 보냈어요.`, 3 * 60_000);
  }
}
const specMark = (k) => `${SHOT_MARK[scrim.specShots?.[k]] ?? '⏳'}${spectatorOf(k).name}`;

// 캡처 전송 여부: game.shots[역할] = 'sent' | 'no' (역할 = 'k' 킬러, 0~3 생존자 칸)
const SHOT_MARK = { sent: '✅', no: '❌' };
function shotLines() {
  const gs = [...scrim.games.entries()].sort((a, b) => a[0] - b[0]).map(([, g]) => g);
  if (!gs.length) return '';
  const who = (g, key, p) => `${SHOT_MARK[g.shots?.[key]] ?? '⏳'}${p.name}`;
  return '\n\n📸 **결과창 캡처** (✅ 보냄 · ❌ 못 보냄 · ⏳ 아직)\n' +
    [...scrim.games.entries()].sort((a, b) => a[0] - b[0]).map(([k, g]) => `${g.label}: 관전 ${specMark(k)} / 킬러 ${who(g, 'k', g.killer)} / ${g.survivors.map((p, n) => who(g, n, p)).join(' ')}`).join('\n');
}

function shotRow(uid, game, key) {
  const st = game.shots?.[key];
  return row(
    btn(`x:${uid}:${key}:sent`, '전송했어요', st === 'sent' ? ButtonStyle.Success : ButtonStyle.Secondary),
    btn(`x:${uid}:${key}:no`, '전송하지 못 했어요', st === 'no' ? ButtonStyle.Danger : ButtonStyle.Secondary),
  );
}
const shotReply = (st) => (st === 'sent' ? '\n🙏 캡처 보내 줘서 고마워요!' : st === 'no' ? '\n📸 다음엔 꼭 보내주세요!' : '');

function votedDm(uid, game, slot) {
  return {
    content: `✅ **${game.label}** 투표 완료. 고마워요!\n${SURV_HINT}\n캡처를 보냈나요?${shotReply(game.shots?.[slot])}`,
    components: [shotRow(uid, game, slot)],
  };
}

function survivorDm(uid, game, slot) {
  return {
    content:
      `🗳️ **${game.label}** 끝! 이번 판 생존자 중에서 가장 잘한 1명을 골라 주세요.\n` +
      '본인은 뺐어요. 익명이고 결과는 공개하지 않아요. 한 번 누르면 바꿀 수 없어요.\n' + SURV_HINT,
    components: [
      row(...game.survivors.map((p, t) => ({ p, t })).filter(({ t }) => t !== slot).map(({ p, t }) => btn(`v:${uid}:${slot}:${t}`, p.name, ButtonStyle.Primary))),
    ],
  };
}

function killerDm(uid, game) {
  const pick = (field, n) => (game[field] === n ? ButtonStyle.Success : ButtonStyle.Secondary);
  const show = (v, unit) => (v === undefined ? '아직 안 고름' : `${v}${unit}`);
  const ready = game.reported;
  const allKill = game.kills === 4;
  return {
    content:
      `🔪 **${game.label}** 끝! 킬러 결과를 눌러 주세요.\n` +
      `킬러: **${game.character ?? '아직 안 고름'}** · 킬 수: **${show(game.kills, '킬')}**` + (allKill ? ` · 남은 발전기: **${show(game.gensLeft, '개')}** ` + (game.gensLeft === undefined ? ' ← 올킬이라 남은 발전기도 골라 주세요' : '') : '') + '\n' +
      (ready ? '입력 완료! 잘못 골랐으면 **내전 종료 전까지** 다시 눌러 고칠 수 있어요.' : '') + '\n' + SHOT_HINT +
      (ready ? `\n캡처를 보냈나요?${shotReply(game.shots?.k)}` : ''),
    components: [
      row(...[0, 1, 2, 3, 4].map((n) => btn(`k:${uid}:kills:${n}`, `${n}킬`, pick('kills', n)))),
      ...(allKill ? [[0, 1, 2], [3, 4, 5]] : []).map((ns) => row(...ns.map((n) => btn(`k:${uid}:gensLeft:${n}`, `발전기 ${n}개 남음`, pick('gensLeft', n))))),
      characterRow(uid, game),
      ...(ready ? [shotRow(uid, game, 'k')] : []),
    ],
  };
}

// 내가 한 킬러 고르기 (2026-12-09 사용자: 현황판 '킬러' 자리에 킬러 종류 표시).
// 고르는 칸은 25개까지라 앞쪽 23명 / 나머지 22명으로 나누고, 끝에 쪽 넘기기와 "이름으로 찾기"를 둔다.
// 찾기(사용자 요청): 입력창에 이름 일부나 초성(ㅇㄹ)을 넣으면 맞는 킬러만 목록에 보여 준다.
const CHAR_PAGE = 23;
const CHO = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';
const chosung = (w) => [...w].map((c) => { const n = c.charCodeAt(0) - 0xac00; return n >= 0 && n < 11172 ? CHO[Math.floor(n / 588)] : c; }).join('');
function findKillers(q) {
  const t = String(q ?? '').replace(/\s/g, '');
  if (!t) return [];
  const exact = KILLERS.filter((k) => k.replace(/\s/g, '') === t);
  if (exact.length) return exact;
  // 이름·초성·별명(ALIASES) 중 하나라도 맞으면. 별명이 딱 맞으면 그 킬러를 먼저.
  const lower = t.toLowerCase();
  const aliasExact = KILLERS.filter((k) => (ALIASES[k] ?? []).some((a) => a.toLowerCase().replace(/\s/g, '') === lower));
  if (aliasExact.length === 1) return aliasExact;
  return KILLERS.filter((k) => {
    const n = k.replace(/\s/g, '');
    if (n.includes(t) || chosung(n).includes(t)) return true;
    return (ALIASES[k] ?? []).some((a) => a.toLowerCase().replace(/\s/g, '').includes(lower));
  });
}
function characterRow(uid, game) {
  const search = { label: '🔍 이름으로 찾기', value: '#s' };
  let list, extra;
  if (game.charFound) {
    list = game.charFound.slice(0, 23);
    extra = [{ label: '◀ 전체 목록', value: '#0' }, search];
  } else {
    const page = game.charPage ?? (game.character && KILLERS.indexOf(game.character) >= CHAR_PAGE ? 1 : 0);
    list = page === 0 ? KILLERS.slice(0, CHAR_PAGE) : KILLERS.slice(CHAR_PAGE);
    extra = [
      page === 0
        ? { label: `▶ 다른 킬러 보기 (${KILLERS[CHAR_PAGE]}~${KILLERS.at(-1)})`, value: '#1' }
        : { label: `◀ 앞쪽 킬러 보기 (${KILLERS[0]}~${KILLERS[CHAR_PAGE - 1]})`, value: '#0' },
      search,
    ];
  }
  const options = [...list.map((name) => ({ label: name, value: name, default: name === game.character })), ...extra];
  return row(
    new StringSelectMenuBuilder()
      .setCustomId(`q:${uid}`)
      .setPlaceholder(game.charFound ? `찾은 킬러 ${game.charFound.length}명 중에서 고르기` : game.character ? `내가 한 킬러: ${game.character}` : '내가 한 킬러 고르기 (🔍 찾기도 있어요)')
      .addOptions(options),
  );
}
const killerSearchModal = (uid) =>
  new ModalBuilder()
    .setCustomId(`qm:${uid}`)
    .setTitle('킬러 찾기')
    .addComponents(row(new TextInputBuilder().setCustomId('q').setLabel('킬러 이름·별명·초성 (예: 원령, 사다코, ㅇㄹ)').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(20)));

// 내전 시작: 운영자마다 고르는 중인 명단
// 순서: 운영진 → 공격 순서(직접/랜덤) → 직접: 선공 팀·후공 팀 세트별 킬러 / 랜덤: A팀·B팀 4명씩 → 랜덤 배정 결과
const drafts = new Map(); // userId → { managers, first: [v×4], second: [v×4], teamA: [v], teamB: [v] }
const newDraft = () => ({ managers: [], first: [null, null, null, null], second: [null, null, null, null], teamA: [], teamB: [] });

let chooser = ORGANIZER_ID; // 지금 명단을 고르는 사람 (시험 모드 '나' 칸에 쓴다)
function choices(uid = chooser) {
  const list = roster.filter((p) => discordOf(p.id)).map((p) => ({ label: p.name, value: p.id }));
  // 시험 모드: 혼자서 8칸을 채울 수 있게 '나(시험 n)' 칸을 넣어 준다
  if (TEST_MODE) for (let n = 1; n <= 8; n++) list.push({ label: `나(시험 ${n})`, value: `d:${uid}:${n}` });
  return list.slice(0, 25);
}
const optLabel = (v) => choices().find((o) => o.value === v)?.label ?? v;

function startHeader(step, title) {
  const unlinked = roster.filter((p) => !discordOf(p.id)).map((p) => p.name);
  return (
    `**내전 시작 (${step}) · ${title}**` +
    (scrim ? '\n⚠️ 지금 진행 중인 내전은 새 명단으로 바뀌어요.' : '') +
    (unlinked.length ? `\n-# 디스코드 연결 안 된 사람(목록에 없음): ${unlinked.join(', ')} → **플레이어 연결**` : '')
  );
}

// 1단계: 운영진
function startManagerPage(draft) {
  const ids = draft.managers;
  return {
    content:
      startHeader('1/3', '운영진') +
      '\n경기 종료·재경기를 같이 누를 사람을 골라 주세요(선택). 영재님은 항상 할 수 있어요.\n' +
      (ids.length ? `지금: ${ids.map((m) => `<@${m}>`).join(', ')}` : '지금: 없음 (영재님만)'),
    components: [
      row(new UserSelectMenuBuilder().setCustomId('s:mgrsel').setPlaceholder('운영진 (최대 5명, 비워도 돼요)').setMinValues(0).setMaxValues(5).setDefaultUsers(ids)),
      row(btn('s:to:mode', '다음 ▶', ButtonStyle.Primary)),
    ],
    allowedMentions: { parse: [] },
  };
}

// 2단계: 공격 순서 방식
function modePage() {
  return {
    content: startHeader('2/3', '공격 순서') + '\n**공격 순서는 어떻게 할까요?**',
    components: [
      row(btn('s:mode:manual', '직접 설정할게요', ButtonStyle.Primary), btn('s:mode:random', '랜덤으로 배정할게요', ButtonStyle.Primary)),
      row(btn('s:to:mgr', '◀ 운영진')),
    ],
  };
}

// 3단계(직접): 세트별 킬러. page 0 = 선공 팀, 1 = 후공 팀
function draftPage(draft, page) {
  const team = page === 0 ? 'first' : 'second';
  const opts = choices();
  const selects = [0, 1, 2, 3].map((n) =>
    row(
      new StringSelectMenuBuilder()
        .setCustomId(`s:sel:${page}:${n}`)
        .setPlaceholder(`${n + 1}세트 ${page === 0 ? '선공' : '후공'} 킬러`)
        .addOptions(opts.map((o) => ({ ...o, default: draft[team][n] === o.value }))),
    ));
  const filled = draft[team].every(Boolean);
  const nav =
    page === 0
      ? row(btn('s:to:mode', '◀ 공격 순서'), btn('s:to:manual1', '다음: 후공 팀 ▶', ButtonStyle.Primary, !filled))
      : row(btn('s:to:manual0', '◀ 선공 팀'), btn('s:go', '✅ 1세트 선공부터 시작', ButtonStyle.Success, !filled));
  return {
    content: startHeader('3/3', `직접 설정 · ${page === 0 ? '선공' : '후공'} 팀`) + '\n세트마다 킬러를 할 사람을 골라 주세요. 같은 팀 4명이 한 번씩이에요.',
    components: [...selects, nav],
  };
}

// 3단계(랜덤): A팀·B팀 4명씩
function randomTeamsPage(draft, warn = '') {
  const opts = choices();
  const pick = (key, label) =>
    row(
      new StringSelectMenuBuilder()
        .setCustomId(`s:team:${key}`)
        .setPlaceholder(`${label} 4명`)
        .setMinValues(4)
        .setMaxValues(4)
        .addOptions(opts.map((o) => ({ ...o, default: draft[key].includes(o.value) }))),
    );
  const ready = draft.teamA.length === 4 && draft.teamB.length === 4;
  return {
    content: startHeader('3/3', '랜덤 배정') + '\n두 팀을 4명씩 골라 주세요. 어느 팀이 선공할지와 세트별 킬러 순서는 봇이 랜덤으로 정해요.' + (warn ? `\n⚠️ ${warn}` : ''),
    components: [pick('teamA', '1팀'), pick('teamB', '2팀'), row(btn('s:to:mode', '◀ 공격 순서'), btn('s:shuffle', '🎲 랜덤 배정', ButtonStyle.Primary, !ready))],
  };
}

// 랜덤 배정 결과
function randomResultPage(draft) {
  const lines = [1, 2, 3, 4].map((n) => `${n}세트 · 선공 킬러 **${optLabel(draft.first[n - 1])}** / 후공 킬러 **${optLabel(draft.second[n - 1])}**`);
  const [f, sc] = draft.firstTeam === 'teamA' ? ['1팀', '2팀'] : ['2팀', '1팀'];
  return {
    content:
      startHeader('3/3', '랜덤 배정 결과') +
      `\n🎲 **${f}**이 선공(A팀), **${sc}**이 후공(B팀)이에요.\n` + lines.join('\n'),
    components: [row(btn('s:to:random', '◀ 팀 다시 고르기'), btn('s:shuffle', '🎲 다시 뽑기'), btn('s:go', '✅ 이대로 시작', ButtonStyle.Success))],
  };
}

const shuffle = (xs) => {
  const a = [...xs];
  for (let j = a.length - 1; j > 0; j--) {
    const r = Math.floor(Math.random() * (j + 1));
    [a[j], a[r]] = [a[r], a[j]];
  }
  return a;
};

// 패널의 운영진 버튼 (진행 중인 내전)
function managerPage(ids) {
  return {
    content:
      '**운영진** (선택)\n경기 종료·재경기를 같이 누를 사람을 골라 주세요. 영재님은 항상 할 수 있어요.\n' +
      (ids.length ? `지금: ${ids.map((m) => `<@${m}>`).join(', ')}` : '지금: 없음 (영재님만)'),
    components: [
      row(new UserSelectMenuBuilder().setCustomId('m:sel').setPlaceholder('운영진 (최대 5명, 비워도 돼요)').setMinValues(0).setMaxValues(5).setDefaultUsers(ids)),
      row(btn('m:done', '완료', ButtonStyle.Primary)),
    ],
    allowedMentions: { parse: [] },
  };
}

function personOf(value) {
  if (value.startsWith('d:')) return { id: value.split(':')[1], name: optLabel(value), player: undefined };
  return { id: discordOf(value), name: rosterName(value), player: value };
}

// 플레이어 연결: 운영자마다 고르는 중인 값
const linkDrafts = new Map();
function linkPage(d) {
  const linkedPs = roster.filter((p) => discordOf(p.id));
  const free = roster.filter((p) => !discordOf(p.id));
  const linked = linkedPs.map((p) => `${p.name} = <@${discordOf(p.id)}>`);
  return {
    content:
      '**플레이어 연결** · 디스코드 사람과 사이트 이름을 하나씩 고르면 바로 저장돼요.\n' +
      (linked.length ? `연결됨: ${linked.join(', ')}` : '아직 연결된 사람이 없어요.') +
      (d.message ? `\n${d.message}` : ''),
    components: [
      row(new UserSelectMenuBuilder().setCustomId('l:user').setPlaceholder('디스코드 사람')),
      // 이미 연결된 이름은 목록에서 뺀다. 잘못 연결했으면 아래 '연결 풀기'로 풀면 다시 나온다.
      row(
        free.length
          ? new StringSelectMenuBuilder().setCustomId('l:player').setPlaceholder('사이트 이름 (아직 연결 안 된 사람)').addOptions(free.slice(0, 25).map((p) => ({ label: p.name, value: p.id })))
          : new StringSelectMenuBuilder().setCustomId('l:player').setPlaceholder('모두 연결됐어요').addOptions([{ label: '-', value: '-' }]).setDisabled(true),
      ),
      ...(linkedPs.length
        ? [row(new StringSelectMenuBuilder().setCustomId('l:unlink').setPlaceholder('잘못 연결했으면 여기서 연결 풀기').addOptions(linkedPs.slice(0, 25).map((p) => ({ label: p.name, value: p.id }))))]
        : []),
    ],
    allowedMentions: { parse: [] },
  };
}

// ---------- 동작 ----------

function siteEntry(game) {
  return {
    date: scrim.date,
    set: game.set,
    side: game.side,
    killer: game.killer.player ?? null,
    survivors: game.survivors.map((p, i) => ({ player: p.player ?? null, votes: game.counts[i] })),
    voted: game.votedSlots.size,
    kills: game.kills ?? null,
    gensLeft: game.gensLeft ?? null,
    character: game.character ?? null,
  };
}

async function finish(client, game, fixed = false) {
  const line = game.summary() + (fixed ? ' (킬러가 고침)' : '');
  mkdirSync(file('results'), { recursive: true });
  appendFileSync(join(file('results'), `${scrim.date}.txt`), line + '\n');
  const entry = siteEntry(game);
  done = [...done.filter((e) => !(e.set === entry.set && e.side === entry.side)), entry];
  saveState();
  try {
    const organizer = await client.users.fetch(ORGANIZER_ID);
    await organizer.send(`[${scrim.date}] ${line}`);
  } catch (e) {
    console.error('운영자 DM 실패 (results 파일에는 저장됨):', e.message);
  }
  await refreshPanel(client);
  console.log(`${game.label} 마감 (결과는 results 파일과 운영자 DM에만)`);
}

async function startGame(client, channelId, k) {
  const game = scrim.start(k);
  game.shots = {};
  const uid = String(++uidSeq);
  games.set(uid, { k, game });
  lastStart = Date.now();
  saveState();
  const failed = [];
  const send = async (person, payload) => {
    try {
      await (await client.users.fetch(person.id)).send(payload);
    } catch {
      failed.push(person.name);
    }
  };
  await send(game.killer, killerDm(uid, game));
  for (let slot = 0; slot < 4; slot++) await send(game.survivors[slot], survivorDm(uid, game, slot));
  const warn = failed.length
    ? `\n⚠️ ${[...new Set(failed)].join(', ')}님에게 DM을 못 보냈어요. 서버 이름 → 개인정보 보호 설정에서 'DM 허용'을 켠 뒤, 운영자가 **재경기** → **경기 종료**를 누르면 다시 보내요.`
    : '';
  await flash(client, channelId, channelText(game) + warn, failed.length ? 3 * 60_000 : FLASH_MS);
  await refreshPanel(client);
  await notifySpectator(client, nextGame());
}

const shotDir = (date) => join(file('screenshots'), date);
const shotCount = (date) => (existsSync(shotDir(date)) ? readdirSync(shotDir(date)).length : 0);

// 보낸 사람이 킬러나 생존자였던 가장 최근 판
function gameOf(userId) {
  if (!scrim) return null;
  const ks = [...scrim.games.keys()].sort((a, b) => b - a);
  for (const k of ks) {
    const g = scrim.games.get(k);
    if (g.killer.id === userId || g.survivors.some((p) => p.id === userId)) return g;
  }
  return null;
}

// 사진이 어느 판 것인지 후보: 끝난 판의 결과창(킬러·생존자) / 지금 판의 관전 정보창
function shotTargets(userId) {
  const out = [];
  const game = gameOf(userId);
  if (game) out.push({ kind: 'result', game });
  const k = scrim && !scrim.pending ? nextGame() : -1;
  if (k !== -1 && spectatorOf(k).id === userId) out.push({ kind: 'spec', k });
  return out;
}
const pendingShots = new Map(); // 토큰 → { userId, images, targets }

async function saveShots(msg) {
  const images = [...msg.attachments.values()].filter((a) => (a.contentType ?? '').startsWith('image/'));
  if (!images.length) return;
  if (!scrim) return msg.reply('지금 진행 중인 내전이 없어서 저장하지 않았어요.');
  const targets = shotTargets(msg.author.id);
  if (!targets.length) return msg.reply('이번 내전에서 끝난 판의 킬러·생존자나, 지금 판을 관전하는 사람만 보낼 수 있어요.');
  const info = images.map((a) => ({ url: a.url, name: a.name }));
  if (targets.length === 1) return msg.reply(await storeShots(msg.client, msg.author, info, targets[0]));
  // 둘 다 될 수 있으면 물어본다 (예: 앞 판 생존자이면서 지금 판 관전)
  const token = Math.random().toString(36).slice(2, 10);
  pendingShots.set(token, { userId: msg.author.id, images: info, targets });
  setTimeout(() => pendingShots.delete(token), 30 * 60_000);
  return msg.reply({
    content: '📸 어떤 사진이에요?',
    components: [row(...targets.map((t, n) => btn(`y:${token}:${n}`,
      t.kind === 'spec' ? `${gameLabel(t.k)} 관전 정보창` : `${t.game.label} 결과창`, ButtonStyle.Primary)))],
  });
}

async function storeShots(client, user, images, target) {
  const dir = shotDir(scrim.date);
  mkdirSync(dir, { recursive: true });
  let label, role, who;
  if (target.kind === 'spec') {
    label = gameLabel(target.k);
    role = '관전';
    who = spectatorOf(target.k).name;
  } else {
    const { game } = target;
    const asKiller = game.killer.id === user.id;
    label = game.label;
    role = asKiller ? '킬러' : '생존자';
    who = (asKiller ? game.killer : game.survivors.find((p) => p.id === user.id))?.name ?? user.username;
  }
  const { set, side } = target.kind === 'spec' ? gameInfo(target.k) : target.game;
  let saved = 0;
  for (const a of images) {
    try {
      const res = await fetch(a.url);
      if (!res.ok) throw new Error(String(res.status));
      const ext = (a.name?.split('.').pop() || 'png').toLowerCase().replace(/[^a-z0-9]/g, '') || 'png';
      const name = `${set}세트${side}_${role}_${who.replace(/[\\/:*?"<>|]/g, '')}_${Date.now()}${saved}.${ext}`;
      writeFileSync(join(dir, name), Buffer.from(await res.arrayBuffer()));
      saved++;
    } catch (e) {
      console.error('캡처 저장 실패:', e.message);
    }
  }
  if (!saved) return '사진을 저장하지 못했어요. 다시 보내 주세요.';
  if (target.kind === 'spec') {
    scrim.specShots = { ...(scrim.specShots ?? {}), [target.k]: 'sent' };
  } else {
    // 사진을 보냈으면 '전송했어요'로 자동 표시 (시험 모드에선 아직 안 보낸 첫 칸)
    const { game } = target;
    const keys = game.killer.id === user.id ? ['k'] : game.survivors.map((p, n) => (p.id === user.id ? n : null)).filter((n) => n !== null);
    const key = keys.find((x) => game.shots?.[x] !== 'sent') ?? keys[0];
    game.shots = { ...(game.shots ?? {}), [key]: 'sent' };
  }
  await refreshPanel(client);
  return `📸 **${label}** ${role === '관전' ? '관전 정보창' : '결과창'} ${saved}장 저장했어요. 고마워요!`;
}

async function stopScrim(client) {
  // 덜 모인 판도 마감해서 함께 올린다
  for (const g of scrim.games.values()) if (!g.closed) { g.close(); await finish(client, g); }
  let note;
  if (TEST_MODE) note = '시험 모드라 사이트에는 안 올렸어요.';
  else if (!AUTO) note = '사이트 자동 기록이 꺼져 있어요(.env 비밀번호·GitHub 토큰). `bot/results` 파일을 Claude에게 보내 주세요.';
  else if (!done.length) note = '마감된 판이 없어서 사이트에 올릴 게 없어요.';
  else {
    try {
      await uploadResults(done);
      const missing = [...new Set(done.flatMap((e) => [e.killer, ...e.survivors.map((s) => s.player)]).filter((p) => !p))];
      note = `✅ ${done.length}판 결과를 사이트에 올렸어요. 그 판들이 사이트에 기록되면 추천 표·남은 발전기·맵이 같이 반영돼요.` +
        (missing.length ? '\n⚠️ 연결 안 된 사람이 있던 판은 일부가 빠질 수 있어요.' : '');
    } catch (e) {
      console.error('사이트 기록 실패:', e.message);
      return `⚠️ 사이트에 올리지 못했어요: ${e.message.slice(0, 150)}\n다시 **내전 종료**를 누르거나, \`bot/results\` 파일을 Claude에게 보내 주세요.`;
    }
  }
  const date = scrim.date;
  const shots = shotCount(date);
  if (shots) note += `\n📸 결과창 캡처 ${shots}장: PC의 \`bot/screenshots/${date}\` 폴더를 통째로 Claude에게 올려 주세요.`;
  scrim = null;
  done = [];
  games.clear();
  rmSync(file('state.json'), { force: true });
  await refreshPanel(client);
  return `📋 ${date} 내전을 끝냈어요. ${note}`;
}

// ---------- 디스코드 ----------

const commands = [
  new SlashCommandBuilder().setName('패널').setDescription('이 채널에 내전 봇 버튼 패널을 올려요 (운영자만)'),
].map((c) => c.toJSON());

const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.DirectMessages],
  partials: [Partials.Channel], // 처음 받는 DM도 놓치지 않게
});

client.on(Events.MessageCreate, async (msg) => {
  if (msg.author.bot || msg.guildId) return; // DM만
  try {
    await saveShots(msg);
  } catch (e) {
    console.error(e);
  }
});

client.once(Events.ClientReady, async (c) => {
  const guild = await c.guilds.fetch(GUILD_ID);
  await guild.commands.set(commands);
  console.log(`${c.user.tag} 로그인. ${guild.name} 서버에 명령어 등록 완료.${TEST_MODE ? ' (시험 모드)' : ''}`);
  if (scrim) console.log('오늘 내전을 이어서 해요.');
  if (siteEnabled()) {
    try {
      roster = await loadRoster();
      console.log(`사이트 명단 ${roster.length}명 불러옴.${AUTO ? ' 내전 종료 때 사이트에 자동 기록해요.' : ''}`);
    } catch (e) {
      console.error('사이트 명단을 못 불러왔어요 (비밀번호나 GitHub 토큰 확인):', e.message);
    }
  } else console.log('사이트 명단·자동 기록 꺼짐 (.env 에 DBD_SCRIM_PASSWORD, GITHUB_TOKEN 없음).');
  if (!panel) console.log('봇 채널에서 /패널 을 입력해 버튼 패널을 올려 주세요.');
  await refreshPanel(c);
});

// 운영진·시작한 사람도 누를 수 있는 버튼. 나머지는 운영자만(STARTER_OK는 시작한 사람도).
const MANAGER_OK = new Set(['p:end', 'p:endforce', 'p:replay']);
// 시작한 사람도 누를 수 있는 버튼 (명단 다시 짜기·확인 없이 시작·운영진 바꾸기)
const STARTER_OK = /^(p:start|p:forcestart|p:managers|m:|s:)/;
const isOrganizer = (i) => i.user.id === ORGANIZER_ID;
const isStarter = (i) => Boolean(scrim?.starter && scrim.starter === i.user.id) || startLock?.id === i.user.id;
const isManager = (i) => isOrganizer(i) || isStarter(i) || Boolean(scrim?.managers?.includes(i.user.id));

// 내전 시작 잠금: 먼저 누른 사람만 명단을 짠다. 10분 동안 아무것도 안 하면 풀린다.
let startLock = null; // { id, at }
const LOCK_MS = 10 * 60_000;
const lockExpired = () => !startLock || Date.now() - startLock.at > LOCK_MS;

// 나만 보이는 답도 잠깐 뒤에 지운다
const later = (i, ms) => setTimeout(() => i.deleteReply().catch(() => {}), ms);
const say = async (i, content, ms = 15_000) => {
  await i.reply({ content, flags: ephemeral, allowedMentions: { parse: [] } });
  later(i, ms);
};

client.on(Events.InteractionCreate, async (i) => {
  try {
    if (i.isChatInputCommand() && i.commandName === '패널') {
      if (i.user.id !== ORGANIZER_ID) return say(i, '운영자만 쓸 수 있어요.');
      if (panel) {
        try {
          const old = await (await i.client.channels.fetch(panel.channelId)).messages.fetch(panel.messageId);
          await old.delete();
        } catch {}
      }
      const { attachments, ...first } = await panelWithImage();
      const msg = await i.channel.send(first);
      panel = { channelId: i.channelId, messageId: msg.id };
      writeJson('panel.json', panel);
      return say(i, '패널을 올렸어요. 메시지를 고정해 두면 찾기 쉬워요.');
    }
    if (i.isModalSubmit() && i.customId.startsWith('qm:')) return await onKillerSearch(i);
    if (!i.isMessageComponent()) return;
    const id = i.customId;
    if (id === 'p:start' || id.startsWith('s:')) chooser = i.user.id;
    if (MANAGER_OK.has(id)) {
      if (!isManager(i)) return say(i, '운영자·내전 시작한 사람·이번 내전 운영진만 누를 수 있어요.');
    } else if (id === 'p:start') {
      // 아무나. 단, 다른 사람이 준비 중이거나 진행 중인 내전이 있으면 그 사람(과 운영자)만
      if (!isOrganizer(i)) {
        if (scrim && scrim.starter !== i.user.id) return say(i, `이미 <@${scrim.starter ?? ORGANIZER_ID}>님이 시작한 내전이 있어요.`);
        if (!scrim && startLock && !lockExpired() && startLock.id !== i.user.id) return say(i, `<@${startLock.id}>님이 지금 내전을 준비하고 있어요.`);
      }
    } else if (STARTER_OK.test(id)) {
      if (!isOrganizer(i) && !isStarter(i)) return say(i, '운영자와 내전을 시작한 사람만 누를 수 있어요.');
    } else if (/^[pslm]:/.test(id) && !isOrganizer(i)) return say(i, '운영자만 누를 수 있어요.');

    // --- 패널 ---
    if (id === 'p:start') {
      if (!roster.length) return say(i, '사이트 명단을 못 불러왔어요. `.env`의 사이트 비밀번호와 GitHub 토큰을 확인해 주세요.');
      const draft = newDraft();
      drafts.set(i.user.id, draft);
      if (!scrim) {
        startLock = { id: i.user.id, at: Date.now() };
        setTimeout(() => lockExpired() && refreshPanel(i.client), LOCK_MS + 1_000); // 잠금이 풀리면 패널 문구도
        await i.reply({ ...startManagerPage(draft), flags: ephemeral });
        return refreshPanel(i.client);
      }
      return i.reply({ ...startManagerPage(draft), flags: ephemeral });
    }
    if (id === 'p:end' || id === 'p:endforce') {
      if (!scrim) return say(i, '진행 중인 내전이 없어요.');
      if (scrim.pending) return say(i, '아직 참여 확인 중이에요.');
      const k = nextGame();
      if (k === -1) return say(i, '8판을 다 했어요. 운영자가 **내전 종료**를 눌러 주세요.');
      if (id === 'p:end' && Date.now() - lastStart < 60_000) {
        await i.reply({
          content: `방금 다른 사람이 **경기 종료**를 눌렀어요. 정말 **${gameLabel(k)}**도 끝났나요?`,
          components: [row(btn('p:endforce', `네, ${gameLabel(k)} 끝`, ButtonStyle.Danger))],
          flags: ephemeral,
        });
        return later(i, 60_000);
      }
      await say(i, `${gameLabel(k)} 투표 DM을 보내는 중이에요.`);
      return startGame(i.client, i.channelId, k);
    }
    if (id === 'p:replay') {
      const k = lastGame();
      if (!scrim || k === -1) return say(i, '다시 할 판이 없어요.');
      // 방금 판을 안 한 것으로 되돌린다. 다시 끝나면 경기 종료로 DM을 새로 보낸다.
      const label = gameLabel(k);
      scrim.games.delete(k);
      scrim.started.delete(k);
      const { set, side } = { set: Math.floor(k / 2) + 1, side: k % 2 ? '후공' : '선공' };
      done = done.filter((e) => !(e.set === set && e.side === side));
      lastStart = 0;
      saveState();
      await say(i, `${label} 재경기로 바꿨어요.`);
      await flash(i.client, i.channelId, `🔁 **${label}** 재경기! 앞의 투표는 무효예요. 끝나면 **경기 종료**를 눌러 주세요.`);
      return refreshPanel(i.client);
    }
    if (id === 'p:results') {
      const list = scrim ? [...scrim.games.entries()].sort((a, b) => a[0] - b[0]).map(([, g]) => (g.closed ? '' : '(진행 중) ') + g.summary()) : [];
      return say(i, list.length ? list.join('\n') : '오늘 결과가 없어요. (마감된 결과는 bot/results 파일에도 있어요)', 2 * 60_000);
    }
    if (id === 'p:link') {
      if (!roster.length) return say(i, '사이트 명단을 못 불러왔어요. `.env`의 사이트 비밀번호와 GitHub 토큰을 확인해 주세요.');
      const d = {};
      linkDrafts.set(i.user.id, d);
      return i.reply({ ...linkPage(d), flags: ephemeral });
    }
    if (id === 'p:stop') {
      if (!scrim) return say(i, '진행 중인 내전이 없어요.');
      const open = [...scrim.games.values()].filter((g) => !g.closed).length;
      await i.reply({
        content: `오늘 내전을 끝낼까요? 마감된 ${done.length}판${open ? `과 덜 모인 ${open}판` : ''}의 결과를 사이트에 올려요.`,
        components: [row(btn('p:stopyes', '네, 내전 종료', ButtonStyle.Danger))],
        flags: ephemeral,
      });
      return later(i, 2 * 60_000);
    }
    if (id === 'p:stopyes') {
      if (!scrim) return i.update({ content: '이미 끝났어요.', components: [] });
      await i.deferUpdate();
      await i.editReply({ content: await stopScrim(i.client), components: [] });
      return later(i, 2 * 60_000);
    }

    // --- 내전 시작 명단 고르기 ---
    if (id.startsWith('s:')) {
      const draft = drafts.get(i.user.id);
      if (!draft) return i.update({ content: '오래된 창이에요. **내전 시작**을 다시 눌러 주세요.', components: [] });
      if (!scrim) {
        if (startLock && !lockExpired() && startLock.id !== i.user.id && !isOrganizer(i))
          return i.update({ content: `<@${startLock.id}>님이 지금 내전을 준비하고 있어요.`, components: [] });
        startLock = { id: i.user.id, at: Date.now() }; // 누를 때마다 10분 연장
      }
      if (id === 's:mgrsel') {
        draft.managers = i.values.filter((v) => v !== ORGANIZER_ID && v !== i.user.id);
        return i.update(startManagerPage(draft));
      }
      if (id === 's:to:mgr') return i.update(startManagerPage(draft));
      if (id === 's:to:mode') return i.update(modePage());
      if (id === 's:mode:manual' || id === 's:to:manual0') return i.update(draftPage(draft, 0));
      if (id === 's:to:manual1') return i.update(draftPage(draft, 1));
      if (id === 's:mode:random' || id === 's:to:random') return i.update(randomTeamsPage(draft));
      if (id.startsWith('s:sel:')) {
        const [, , page, n] = id.split(':');
        draft[page === '0' ? 'first' : 'second'][Number(n)] = i.values[0];
        return i.update(draftPage(draft, Number(page)));
      }
      if (id.startsWith('s:team:')) {
        draft[id.split(':')[2]] = i.values;
        return i.update(randomTeamsPage(draft));
      }
      if (id === 's:shuffle') {
        if (draft.teamA.length !== 4 || draft.teamB.length !== 4) return i.update(randomTeamsPage(draft, '1팀과 2팀을 4명씩 골라 주세요.'));
        if (!TEST_MODE && new Set([...draft.teamA, ...draft.teamB]).size !== 8)
          return i.update(randomTeamsPage(draft, '두 팀에 같은 사람이 있어요. 8명을 서로 다르게 골라 주세요.'));
        draft.firstTeam = Math.random() < 0.5 ? 'teamA' : 'teamB'; // 선공 팀도 랜덤
        const other = draft.firstTeam === 'teamA' ? 'teamB' : 'teamA';
        draft.first = shuffle(draft[draft.firstTeam]);
        draft.second = shuffle(draft[other]);
        return i.update(randomResultPage(draft));
      }
      if (id === 's:go') {
        const all = [...draft.first, ...draft.second];
        if (all.some((v) => !v)) return i.update(modePage());
        if (!TEST_MODE && new Set(all).size !== 8) {
          const p = draftPage(draft, 1);
          return i.update({ ...p, content: p.content + '\n⚠️ 8명을 서로 다르게 골라 주세요.' });
        }
        const people = (vals, side) =>
          vals.map((v, n) => {
            const p = personOf(v);
            return p;
          });
        const prevStarter = scrim?.starter;
        scrim = new Scrim(today(), people(draft.first, '선공'), people(draft.second, '후공'));
        scrim.started = new Set();
        scrim.managers = draft.managers ?? [];
        scrim.starter = prevStarter && isOrganizer(i) ? prevStarter : i.user.id;
        scrim.pending = true;
        scrim.confirm = {};
        scrim.token = Math.random().toString(36).slice(2, 8); // 예전 확인 DM 무효
        done = [];
        games.clear();
        drafts.delete(i.user.id);
        startLock = null;
        saveState();
        await i.update({ content: '📨 8명에게 참여 확인 DM을 보내는 중이에요. 패널에서 확인 상황을 볼 수 있어요.', components: [] });
        later(i, 10_000);
        await refreshPanel(i.client);
        const failed = await askConfirm(i.client);
        if (failed.length && panel)
          await flash(i.client, panel.channelId,
            `⚠️ ${[...new Set(failed)].join(', ')}님에게 참여 확인 DM을 못 보냈어요. 서버 이름 → 개인정보 보호 설정에서 'DM 허용'을 켜 주세요. 시작한 사람은 **확인 없이 시작**을 누를 수도 있어요.`, 3 * 60_000);
        return;
      }
      return;
    }

    // --- 참여 확인 ---
    if (id === 'p:forcestart') {
      if (!scrim?.pending) return say(i, '참여 확인 중인 내전이 없어요.');
      await say(i, '확인 없이 시작했어요.');
      return activate(i.client);
    }
    if (id.startsWith('c:')) {
      const [, token, team, n, ans] = id.split(':');
      const key = `${team}:${n}`;
      const slot = scrim && scrim.token === token ? slots().find((x) => x.key === key) : null;
      if (!slot) return i.update({ content: '이 참여 확인은 끝났거나 명단이 바뀌었어요.', components: [] });
      if (slot.p.id !== i.user.id) return i.reply({ content: '다른 사람의 참여 확인이에요.' });
      if (!scrim.pending) return i.update({ content: `✅ ${scrim.date} 내전은 이미 시작했어요.`, components: [] });
      scrim.confirm[key] = ans === 'yes' ? 'yes' : 'no';
      saveState();
      await i.update(confirmDm(slot));
      if (ans !== 'yes') {
        try {
          for (const to of new Set([ORGANIZER_ID, scrim.starter].filter(Boolean)))
            await (await i.client.users.fetch(to)).send(`❌ ${slot.p.name}님이 ${scrim.date} 내전 **불참**을 눌렀어요. 패널의 **내전 시작**으로 명단을 바꿔 주세요.`).catch(() => {});
        } catch {}
      }
      if (slots().every((x) => scrim.confirm[x.key] === 'yes')) return activate(i.client);
      return refreshPanel(i.client);
    }

    // --- 운영진 바꾸기 ---
    if (id === 'p:managers') {
      if (!scrim) return say(i, '진행 중인 내전이 없어요.');
      return i.reply({ ...managerPage(scrim.managers ?? []), flags: ephemeral });
    }
    if (id === 'm:sel') {
      if (!scrim) return i.update({ content: '진행 중인 내전이 없어요.', components: [] });
      scrim.managers = i.values.filter((v) => v !== ORGANIZER_ID && v !== scrim.starter);
      saveState();
      await i.update(managerPage(scrim.managers));
      return refreshPanel(i.client);
    }
    if (id === 'm:done') {
      await i.update({ content: '✅ 운영진을 저장했어요.', components: [] });
      return later(i, 5_000);
    }

    // --- 플레이어 연결 ---
    if (id.startsWith('l:')) {
      const d = linkDrafts.get(i.user.id) ?? {};
      linkDrafts.set(i.user.id, d);
      if (id === 'l:user') d.user = i.values[0];
      if (id === 'l:player') d.player = i.values[0];
      d.message = '';
      if (id === 'l:unlink') {
        const pid = i.values[0];
        for (const k of Object.keys(links)) if (links[k] === pid) delete links[k];
        writeJson('players.json', links);
        d.message = `↩️ ${rosterName(pid)} 연결을 풀었어요. 다시 고를 수 있어요.`;
        return i.update(linkPage(d));
      }
      if (d.user && d.player) {
        for (const k of Object.keys(links)) if (links[k] === d.player) delete links[k]; // 한 이름엔 한 사람
        links[d.user] = d.player;
        writeJson('players.json', links);
        d.message = `✅ <@${d.user}> = ${rosterName(d.player)} 저장했어요.`;
        d.user = d.player = undefined;
      }
      return i.update(linkPage(d));
    }

    // --- 사진 종류 고르기 (DM) ---
    if (id.startsWith('y:')) {
      const [, token, n] = id.split(':');
      const p = pendingShots.get(token);
      if (!p || p.userId !== i.user.id || !scrim) return i.update({ content: '오래된 질문이에요. 사진을 다시 보내 주세요.', components: [] });
      pendingShots.delete(token);
      await i.deferUpdate();
      return i.editReply({ content: await storeShots(i.client, i.user, p.images, p.targets[Number(n)]), components: [] });
    }

    // --- DM 투표 ---
    const [kind, uid, a, b] = id.split(':');
    if (kind !== 'v' && kind !== 'k' && kind !== 'x' && kind !== 'q') return;
    const entry = games.get(uid);
    if (!entry || scrim?.games.get(entry.k) !== entry.game)
      return i.reply({ content: '이 판은 이미 끝났거나, 다시 보내졌거나, 봇이 다시 켜졌어요.' });
    const { game } = entry;
    if (kind === 'q') {
      // 킬러 종류 고르기 (마감 뒤에도 내전 종료 전까지 고칠 수 있음)
      if (game.killer.id !== i.user.id) return i.reply({ content: '이 판 킬러만 고를 수 있어요.' });
      const v = i.values?.[0];
      if (v === '#s') return i.showModal(killerSearchModal(uid));
      if (v === '#0' || v === '#1') {
        game.charPage = Number(v[1]);
        game.charFound = undefined;
        return i.update(killerDm(uid, game));
      }
      if (!KILLERS.includes(v)) return i.reply({ content: '잘못된 항목이에요.' });
      const changed = game.character !== v;
      game.character = v;
      game.charPage = undefined;
      game.charFound = undefined;
      await i.update(killerDm(uid, game));
      if (changed && game.closed && game.reported) return finish(i.client, game, true);
      return refreshPanel(i.client);
    }
    if (kind === 'x') {
      // 캡처 전송했어요 / 못 했어요 (마감 뒤에도 누를 수 있음)
      const key = a === 'k' ? 'k' : Number(a);
      const owner = key === 'k' ? game.killer : game.survivors[key];
      if (owner?.id !== i.user.id) return i.reply({ content: '다른 사람의 버튼이에요.' });
      game.shots = { ...(game.shots ?? {}), [key]: b === 'sent' ? 'sent' : 'no' };
      await i.update(key === 'k' ? killerDm(uid, game) : votedDm(uid, game, key));
      return refreshPanel(i.client);
    }
    if (kind === 'v') {
      const slot = Number(a);
      if (game.survivors[slot]?.id !== i.user.id) return i.reply({ content: '이 투표는 다른 사람 거예요.' });
      const r = game.vote(slot, Number(b));
      if (r !== 'ok')
        return i.reply({ content: { closed: '이미 마감됐어요.', self: '본인은 뽑을 수 없어요.', already: '이미 투표했어요.', bad: '잘못된 버튼이에요.' }[r] });
      await i.update(votedDm(uid, game, slot));
    } else {
      if (game.killer.id !== i.user.id) return i.reply({ content: '이 판 킬러만 누를 수 있어요.' });
      const wasClosed = game.closed;
      const before = `${game.kills}/${game.gensLeft}`;
      const r = game.report(a, Number(b));
      if (r !== 'ok') return i.reply({ content: '잘못된 버튼이에요.' });
      await i.update(killerDm(uid, game));
      // 이미 마감된 판을 고치면 결과(파일·운영자 DM·사이트에 올릴 목록)를 새 값으로 다시 적는다
      if (wasClosed) {
        if (game.reported && before !== `${game.kills}/${game.gensLeft}`) await finish(i.client, game, true);
        else await refreshPanel(i.client);
        return;
      }
    }
    if (game.closed) await finish(i.client, game);
    else await refreshPanel(i.client);
  } catch (e) {
    console.error(e);
    if (i.isRepliable() && !i.replied && !i.deferred) await say(i, '오류가 났어요.').catch(() => {});
  }
});

// 킬러 찾기 입력창 제출: 하나만 맞으면 바로 고르고, 여러 개면 맞는 것만 목록에 보여 준다
async function onKillerSearch(i) {
  const uid = i.customId.split(':')[1];
  const entry = games.get(uid);
  if (!entry || scrim?.games.get(entry.k) !== entry.game) return i.reply({ content: '이 판은 이미 끝났거나, 다시 보내졌거나, 봇이 다시 켜졌어요.' });
  const { game } = entry;
  if (game.killer.id !== i.user.id) return i.reply({ content: '이 판 킬러만 고를 수 있어요.' });
  const q = i.fields.getTextInputValue('q');
  const found = findKillers(q);
  if (!found.length) {
    game.charFound = undefined;
    await i.update(killerDm(uid, game));
    return i.followUp({ content: `"${q}"(으)로 찾은 킬러가 없어요. 다시 찾거나 목록에서 골라 주세요.` });
  }
  if (found.length > 1) {
    game.charFound = found;
    return i.update(killerDm(uid, game));
  }
  const changed = game.character !== found[0];
  game.character = found[0];
  game.charPage = undefined;
  game.charFound = undefined;
  await i.update(killerDm(uid, game));
  if (changed && game.closed && game.reported) return finish(i.client, game, true);
  return refreshPanel(i.client);
}

client.login(DISCORD_TOKEN);
