import { test } from "node:test";
import assert from 'node:assert/strict';
import { mergeBotResults } from '../assets/bot-results.js';
const sv = (ids, extra = {}) => ids.map((player) => ({ player, ...extra }));
test('봇 결과를 기록에 합치기', () => {
const data = {
  matches: [{ id: 'm1', date: '2026-12-07' }],
  games: [
    { match: 'm1', set: 1, killerTeam: 'A', killer: { player: 'p03' }, survivors: sv(['p07', 'p05', 'p04', 'p02']) },
    { match: 'm1', set: 1, killerTeam: 'B', killer: { player: 'p07' }, survivors: [], kills: 2 },
    { match: 'm1', set: 2, killerTeam: 'A', killer: { player: 'p06' }, survivors: sv(['p07', 'p05', 'p04', 'p02']), gensLeft: 3, map: '해든필드 - 램킨 레인' },
  ],
};
const bot = { games: [
  { date: '2026-12-07', set: 1, side: '선공', killer: 'p03', survivors: [{ player: 'p07', votes: 3 }, { player: 'p05', votes: 1 }, { player: 'p04', votes: 0 }, { player: 'p02', votes: 0 }], kills: 2, gensLeft: 1 },
  { date: '2026-12-07', set: 1, side: '후공', killer: 'p07', survivors: [{ player: 'p03', votes: 4 }], gensLeft: 0, map: '레리 기념 연구소 - 치료관' },
  { date: '2026-12-07', set: 2, side: '선공', killer: 'p06', survivors: [{ player: 'p07', votes: 2 }, { player: 'p05', votes: 1 }, { player: 'p04', votes: 1 }, { player: null, votes: 0 }], gensLeft: 5, map: '스프링우드 - 배드햄 유치원' },
  { date: '2026-12-07', set: 3, side: '선공', killer: 'p04', survivors: [], gensLeft: 2 },
] };
const applied = mergeBotResults(data, bot);
assert.deepEqual(data.games[0].survivors.map((s) => s.votes), [3, 1, 0, 0]);
assert.equal(data.games[0].gensLeft, 1);
assert.equal(data.games[1].gensLeft, 0);          // 간단 기록: 발전기만
assert.equal(data.games[2].gensLeft, 3);          // 기록 값 우선
assert.ok(data.games[2].survivors.every((s) => s.votes == null)); // 연결 안 된 사람 있으면 표 안 넣음
assert.equal(data.games[1].map, '레리 기념 연구소 - 치료관'); // 맵이 비어 있으면 봇 값
assert.equal(data.games[2].map, '해든필드 - 램킨 레인');     // 기록 값 우선
assert.equal(applied.length, 4);
});
