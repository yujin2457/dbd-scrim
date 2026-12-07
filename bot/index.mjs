// 데바데 내전 생존자 추천 투표 봇.
// 실행: npm start (bot/.env 필요, .env.example 참고)
//
// /추천      세트·차례·남은 발전기·생존자 4명을 받아 투표 버튼을 올린다. 누구나 사용 가능.
// /추천결과  오늘 결과를 운영자에게만(본인만 보이게) 보여 준다.
// /추천마감  다 안 찍었어도 투표를 끝낸다. 운영자만.
//
// 비밀 유지: 표 결과는 채널에 올리지 않는다. 마감되면 운영자 DM + bot/results/날짜.txt 에만 남긴다.
// 누가 누구를 찍었는지는 메모리에도 파일에도 남기지 않는다(poll.mjs).

import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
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
import { Poll } from './poll.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const { DISCORD_TOKEN, GUILD_ID, ORGANIZER_ID } = process.env;
for (const [k, v] of Object.entries({ DISCORD_TOKEN, GUILD_ID, ORGANIZER_ID })) {
  if (!v) {
    console.error(`bot/.env 에 ${k} 가 없어요. .env.example 을 참고하세요.`);
    process.exit(1);
  }
}

// 디스코드 사용자 ID → 기록용 이름 (선택). 없으면 서버 별명을 쓴다.
const namesPath = join(here, 'players.json');
const names = existsSync(namesPath) ? JSON.parse(readFileSync(namesPath, 'utf8')) : {};

const ephemeral = MessageFlags.Ephemeral;
const polls = new Map(); // pollId → Poll (봇이 꺼지면 사라짐)
let seq = 0;

const today = () => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

const commands = [
  new SlashCommandBuilder()
    .setName('추천')
    .setDescription('이번 판 생존자 추천 투표를 시작해요 (익명, 결과 비공개)')
    .addIntegerOption((o) => o.setName('세트').setDescription('몇 세트').setRequired(true).setMinValue(1).setMaxValue(4))
    .addStringOption((o) =>
      o.setName('차례').setDescription('선공/후공').setRequired(true)
        .addChoices({ name: '선공', value: '선공' }, { name: '후공', value: '후공' }))
    .addIntegerOption((o) =>
      o.setName('남은발전기').setDescription('게임이 끝났을 때 남은 발전기 (0 = 다 돌아감)').setRequired(true).setMinValue(0).setMaxValue(5))
    .addUserOption((o) => o.setName('생존자1').setDescription('생존자').setRequired(true))
    .addUserOption((o) => o.setName('생존자2').setDescription('생존자').setRequired(true))
    .addUserOption((o) => o.setName('생존자3').setDescription('생존자').setRequired(true))
    .addUserOption((o) => o.setName('생존자4').setDescription('생존자').setRequired(true)),
  new SlashCommandBuilder().setName('추천결과').setDescription('오늘 추천 투표 결과 보기 (운영자만, 나만 보임)'),
  new SlashCommandBuilder()
    .setName('추천마감')
    .setDescription('아직 안 끝난 투표를 지금 끝내요 (운영자만)')
    .addIntegerOption((o) => o.setName('세트').setDescription('몇 세트').setRequired(true).setMinValue(1).setMaxValue(4))
    .addStringOption((o) =>
      o.setName('차례').setDescription('선공/후공').setRequired(true)
        .addChoices({ name: '선공', value: '선공' }, { name: '후공', value: '후공' })),
].map((c) => c.toJSON());

function pollMessage(poll) {
  const status = poll.closed ? '투표 마감' : `${poll.votedCount}/4명 투표함`;
  const content =
    `🗳️ **${poll.label}** 생존자 추천 투표 · ${status} · 남은 발전기 ${poll.gensLeft}개\n` +
    (poll.closed
      ? '결과는 공개하지 않아요.'
      : '이번 판 생존자 4명만, 본인 빼고 1명을 눌러 주세요. 익명이고 결과는 공개하지 않아요. 한 번 누르면 바꿀 수 없어요.');
  const row = new ActionRowBuilder().addComponents(
    poll.survivors.map((s) =>
      new ButtonBuilder()
        .setCustomId(`vote:${poll.id}:${s.id}`)
        .setLabel(s.name)
        .setStyle(ButtonStyle.Primary)
        .setDisabled(poll.closed)),
  );
  return { content, components: [row] };
}

const findOpen = (label) => [...polls.values()].reverse().find((p) => p.label === label && p.date === today());

async function finish(client, poll) {
  const line = poll.summary();
  const dir = join(here, 'results');
  mkdirSync(dir, { recursive: true });
  appendFileSync(join(dir, `${poll.date}.txt`), line + '\n');
  try {
    const organizer = await client.users.fetch(ORGANIZER_ID);
    await organizer.send(`[${poll.date}] ${line}`);
  } catch (e) {
    console.error('운영자 DM 실패 (results 파일에는 저장됨):', e.message);
  }
  console.log(`${poll.label} 투표 마감 (결과는 results 파일과 운영자 DM에만)`);
}

const client = new Client({ intents: [GatewayIntentBits.Guilds] });

client.once(Events.ClientReady, async (c) => {
  const guild = await c.guilds.fetch(GUILD_ID);
  await guild.commands.set(commands);
  console.log(`${c.user.tag} 로그인. ${guild.name} 서버에 명령어 등록 완료.`);
});

client.on(Events.InteractionCreate, async (i) => {
  try {
    if (i.isChatInputCommand()) {
      if (i.commandName === '추천') {
        const label = `${i.options.getInteger('세트')}세트 ${i.options.getString('차례')}`;
        const survivors = [1, 2, 3, 4].map((n) => {
          const user = i.options.getUser(`생존자${n}`);
          const member = i.options.getMember(`생존자${n}`);
          return { id: user.id, name: names[user.id] ?? member?.displayName ?? user.username, bot: user.bot };
        });
        if (survivors.some((s) => s.bot)) return i.reply({ content: '봇은 생존자로 넣을 수 없어요.', flags: ephemeral });
        if (new Set(survivors.map((s) => s.id)).size !== 4)
          return i.reply({ content: '생존자 4명을 서로 다르게 골라 주세요.', flags: ephemeral });
        const old = findOpen(label);
        if (old && !old.closed)
          return i.reply({ content: `오늘 ${label} 투표가 이미 진행 중이에요. 다시 하려면 /추천마감 먼저.`, flags: ephemeral });
        const poll = new Poll(String(++seq), label, survivors.map(({ id, name }) => ({ id, name })), i.options.getInteger('남은발전기'));
        poll.date = today();
        polls.set(poll.id, poll);
        return i.reply(pollMessage(poll));
      }

      if (i.user.id !== ORGANIZER_ID) return i.reply({ content: '운영자만 쓸 수 있어요.', flags: ephemeral });

      if (i.commandName === '추천결과') {
        const mine = [...polls.values()].filter((p) => p.date === today());
        const text = mine.length
          ? mine.map((p) => (p.closed ? '' : '(진행 중) ') + p.summary()).join('\n')
          : '오늘 투표가 없어요. (봇을 다시 켰다면 마감된 결과는 bot/results 파일에 있어요)';
        return i.reply({ content: text, flags: ephemeral });
      }

      if (i.commandName === '추천마감') {
        const label = `${i.options.getInteger('세트')}세트 ${i.options.getString('차례')}`;
        const poll = findOpen(label);
        if (!poll || poll.closed) return i.reply({ content: `진행 중인 오늘 ${label} 투표가 없어요.`, flags: ephemeral });
        poll.close();
        await i.reply({ content: `${label} 투표를 마감했어요. 결과는 DM으로 보냈어요.`, flags: ephemeral });
        await poll.message?.edit(pollMessage(poll)).catch(() => {});
        return finish(client, poll);
      }
      return;
    }

    if (i.isButton() && i.customId.startsWith('vote:')) {
      const [, pollId, targetId] = i.customId.split(':');
      const poll = polls.get(pollId);
      if (!poll) return i.reply({ content: '이 투표는 이미 끝났거나 봇이 다시 켜졌어요.', flags: ephemeral });
      poll.message = i.message;
      const r = poll.vote(i.user.id, targetId);
      const msg = {
        ok: '투표됨 ✅',
        closed: '이미 마감된 투표예요.',
        'not-survivor': '이번 판 생존자만 투표할 수 있어요.',
        self: '본인은 뽑을 수 없어요.',
        already: '이미 투표했어요.',
        'bad-target': '잘못된 버튼이에요.',
      }[r];
      await i.reply({ content: msg, flags: ephemeral });
      if (r === 'ok') {
        await i.message.edit(pollMessage(poll)).catch(() => {});
        if (poll.closed) await finish(client, poll);
      }
    }
  } catch (e) {
    console.error(e);
    if (i.isRepliable() && !i.replied) await i.reply({ content: '오류가 났어요.', flags: ephemeral }).catch(() => {});
  }
});

client.login(DISCORD_TOKEN);
