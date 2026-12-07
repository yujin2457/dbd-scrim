// 점수(임시): 생존자·킬러 레이팅
// 한 게임 = 킬러 1명 vs 생존자 4명. 모두 1000점에서 시작한다.
// 생존자가 살아남을 확률 = σ(기준값 + 생존자 실력 − 킬러 실력)  (Elo 눈금: 400점 차 = 10배)
// - 생존자 점수는 팀 결과로 본다: 생존자 4명 평균 실력으로 "4 − 킬 수"명이 살았다고 보고, 4명이 같은 결과를 받는다.
//   (개인 탈출로 보면 어그로를 끌다 죽은 사람이 손해를 봐서, 2026-12-07 사용자와 상의해 팀 결과로 정함)
// - 간단 기록 게임은 생존자 이름이 없으므로 상대 팀 4명 전원을 생존자로 본다.
// 판이 적어서 매 판 갱신(게임 순서에 따라 결과가 달라짐) 대신 전체 게임을 한 번에 맞춘다
// (Bradley-Terry + 정규화). 정규화 때문에 판수가 적은 사람은 1000점 쪽으로 당겨진다.
import { SURVIVORS_PER_GAME, isSimple, isEscaped, killsOf } from './stats.js';

export const RATING_BASE = 1000;
const ELO = 400 / Math.LN10; // 자연로그 단위 → Elo 점수
const PRIOR_SD = 0.75; // 실력 차이의 사전 분포 (Elo로 약 130점)
const ITER = 3000;
const LR = 0.05;
const sigmoid = (x) => 1 / (1 + Math.exp(-x));

// 게임마다 생존자 명단: 결과창 기록은 그대로, 간단 기록은 상대 팀 4명
function survivorTeam(data, g) {
  if (!isSimple(g)) return g.survivors.map((s) => s.player);
  const m = data.matches.find((x) => x.id === g.match);
  return m?.teams[g.killerTeam === 'A' ? 'B' : 'A'] ?? [];
}

export function ratings(data) {
  const games = [];
  const obs = []; // { team: [생존자], killer, n: 사람 수, y: 산 사람 수 }
  for (const g of data.games) {
    const team = survivorTeam(data, g);
    if (!team.length) continue;
    const killer = g.killer.player;
    games.push({ g, team, killer, alive: SURVIVORS_PER_GAME - killsOf(g) });
    // 생존자 4명이 팀 결과("4 − 킬 수"명 생존)를 함께 받는다. 어그로를 끌다 혼자 죽은 사람도 팀이 산 만큼 인정받는다.
    obs.push({ team, killer, n: SURVIVORS_PER_GAME, y: SURVIVORS_PER_GAME - killsOf(g) });
  }

  const S = {}, K = {};
  for (const o of obs) { for (const p of o.team) S[p] ??= 0; K[o.killer] ??= 0; }
  let b = 0;
  const pred = (o) => sigmoid(b + o.team.reduce((a, p) => a + S[p], 0) / o.team.length - K[o.killer]);
  // 경사 상승으로 최대 사후 확률 추정 (변수가 수십 개뿐이라 순식간에 끝난다)
  const people = obs.reduce((a, o) => a + o.n, 0) || 1;
  for (let it = 0; it < ITER; it++) {
    const gS = {}, gK = {};
    let gb = 0;
    for (const p in S) gS[p] = -S[p] / PRIOR_SD ** 2;
    for (const p in K) gK[p] = -K[p] / PRIOR_SD ** 2;
    for (const o of obs) {
      const r = o.y - o.n * pred(o);
      gb += r;
      for (const p of o.team) gS[p] += r / o.team.length;
      gK[o.killer] -= r;
    }
    b += (LR * 10 * gb) / people;
    for (const p in S) S[p] += LR * gS[p];
    for (const p in K) K[p] += LR * gK[p];
  }
  const toElo = (x) => RATING_BASE + x * ELO;

  // 생존자별 판수·탈출, 같이 뛴 동료별 "그 판에서 생존자 팀이 기대보다 더 산 인원" 평균
  const surv = {}, kil = {};
  for (const { g, team, killer, alive } of games) {
    const expected = team.reduce((a, p) => a + sigmoid(b + S[p] - K[killer]), 0);
    const extra = alive - expected;
    for (const p of team) {
      const e = (surv[p] ??= { player: p, games: 0, soloGames: 0, escapes: 0, mates: {} });
      e.games++;
      const s = g.survivors.find((x) => x.player === p);
      if (s) { e.soloGames++; if (isEscaped(s)) e.escapes++; }
      for (const q of team) {
        if (q === p) continue;
        const m = (e.mates[q] ??= { player: q, games: 0, extra: 0 });
        m.games++; m.extra += extra;
      }
    }
    const k = (kil[killer] ??= { player: killer, games: 0, kills: 0 });
    k.games++; k.kills += killsOf(g);
  }
  const survivors = Object.values(surv).map((e) => ({
    ...e,
    rating: toElo(S[e.player]),
    mates: Object.values(e.mates).filter((m) => m.games >= 2)
      .map((m) => ({ player: m.player, games: m.games, avg: m.extra / m.games }))
      .sort((x, y) => y.avg - x.avg || y.games - x.games),
  })).sort((x, y) => y.rating - x.rating);
  const killers = Object.values(kil)
    .map((e) => ({ ...e, rating: toElo(K[e.player]), avgKills: e.kills / e.games }))
    .sort((x, y) => y.rating - x.rating);
  return { survivors, killers, baseEscape: sigmoid(b) };
}
