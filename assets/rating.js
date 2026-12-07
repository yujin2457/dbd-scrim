// 레이팅(임시): 생존자·킬러 레이팅
// 한 게임 = 킬러 1명 vs 생존자 4명. 모두 1000점에서 시작한다.
// 생존자가 살아남을 확률 = σ(기준값 + 생존자 실력 − 킬러 실력)  (Elo 눈금: 400점 차 = 10배)
// - 생존자 점수는 팀 결과("4 − 킬 수"명 생존)를 기본으로, 결과창 점수(블러드포인트)로 기여도만큼 나눠 받는다.
//   (개인 탈출로 보면 어그로를 끌다 죽은 사람이 손해를 봐서, 2026-12-07 사용자 요청으로 기여도 방식으로 정함)
// - 간단 기록 게임은 생존자 이름이 없으므로 상대 팀 4명 전원을 생존자로 본다.
// 판이 적어서 매 판 갱신(게임 순서에 따라 결과가 달라짐) 대신 전체 게임을 한 번에 맞춘다
// (Bradley-Terry + 정규화). 정규화 때문에 판수가 적은 사람은 1000점 쪽으로 당겨진다.
import { SURVIVORS_PER_GAME, isSimple, isEscaped, killsOf } from './stats.js';
import { TIER_VALUE, tierOf } from './killer-tiers.js';

export const RATING_BASE = 1000;
const ELO = 400 / Math.LN10; // 자연로그 단위 → Elo 점수
const PRIOR_SD = 0.75; // 실력 차이의 사전 분포 (Elo로 약 130점)
export const TIER_SCALE = 0.3; // 티어표 점수를 30%로 줄여서 반영 (보정 격차 줄이기)
const CHAR_SD = 0.105; // 티어표 값에서 벗어나는 정도의 사전 분포 (Elo로 약 18점). 킬러마다 판이 적어서 사람보다 더 세게 당긴다
const ITER = 3000;
const LR = 0.05;
const LR_C = Math.min(LR, CHAR_SD ** 2); // 사전 분포가 좁으면 킬러 종류 보폭을 줄여야 발산하지 않는다
const sigmoid = (x) => 1 / (1 + Math.exp(-x));

// 게임마다 생존자 명단: 결과창 기록은 그대로, 간단 기록은 상대 팀 4명
function survivorTeam(data, g) {
  if (!isSimple(g)) return g.survivors.map((s) => s.player);
  const m = data.matches.find((x) => x.id === g.match);
  return m?.teams[g.killerTeam === 'A' ? 'B' : 'A'] ?? [];
}

// 생존자마다 받는 결과(0~1): 팀 결과(산 인원 / 4)를 기본으로, 결과창 점수(블러드포인트)가 있으면
// 팀 평균보다 점수가 높은 만큼 더 받고 낮은 만큼 덜 받는다. 죽었어도 기여가 크면 탈출한 동료보다 더 받을 수 있다.
// 생존자 추천 투표(votes: 받은 표 수, 본인 제외 익명 1인 1표)가 있으면 투표를 더 크게 본다.
// 블러드포인트는 토템·상자처럼 승리와 상관없는 행동으로도 오르기 때문 (2026-12-07 사용자 의견).
const CONTRIB = 0.5; // 기여 비율 1배 차이당 더하고 빼는 몫
// 기여도 비중 (2026-12-07 사용자 결정): 투표 60 : 탈출 20 : 블러드포인트 20. 없는 항목은 빼고 나머지끼리 다시 나눈다.
// 탈출을 조금 넣는 이유: 탈출도 실력이지만, 해치·동료 희생으로 나가는 경우가 있어 크게 두지 않는다.
// 경기 반영 비율 (2026-12-07 사용자 요청): 결과창으로 기록한 판(개인 탈출·기여까지 앎)을 킬 수만 있는 판보다 크게 본다.
export const DETAIL_WEIGHT = 2;
// 생존자 표의 '판수'는 이 날짜 이후 내전만 센다 (표시만, 점수 계산에는 전체 게임 사용)
export const SHOWN_GAMES_FROM = '2026-12-05';
// 생존자 기여도 비중: 목표 20 : 이타심 20 : 대담함 30 : 탈출 20 : 투표 10 (2026-12-07 사용자 결정, BP = 목표+이타심+대담함 70). 없는 항목은 빼고 나머지끼리 다시 나눈다.
// BP는 카테고리 BP(cats)가 있으면 그것을, 없으면 킬러 결과창 블러드포인트(score)를 쓴다.
export const CONTRIB_WEIGHTS = { bloodpoints: 0.7, escape: 0.2, votes: 0.1 };
// 카테고리 BP: 생존자 본인 결과창의 목표·이타심·대담함 블러드포인트(각 0~10,000). 생존은 탈출과 겹쳐서 제외.
// 블러드포인트 총합보다 기여(목표·구출·체이스)를 더 잘 보여줘서 있으면 이쪽을 먼저 쓴다.
// BP 안의 칸별 비중: 목표 20 : 이타심 20 : 대담함 30 (합 70을 1로 맞춤)
export const CAT_WEIGHTS = { objective: 20 / 70, altruism: 20 / 70, boldness: 30 / 70 };
export const CAT_KEYS = Object.keys(CAT_WEIGHTS);
const CAT_MAX = 10000;
const hasCats = (s) => s.cats != null && CAT_KEYS.every((k) => Number.isInteger(s.cats[k]));
// 남은 발전기(gensLeft: 게임이 끝났을 때 안 돌아간 발전기 0~5)는 올킬일 때만 추가 점수로 본다 (2026-12-07 사용자 결정).
// 올킬을 못 하면 생존자가 발전기를 다 돌리고 나간 것이라 남은 발전기에 의미가 없다.
// 킬러 몫 = (킬 수 + 올킬이면 남은 발전기/5) / 5. 남은 발전기 5개 = 1킬 가치.
//   2킬 0.4 · 3킬 0.6 · 올킬+0개 0.8 · 올킬+3개 0.92 · 올킬+5개 1.0
// 생존자 팀은 1 − 킬러 몫을 받는다. 남은 발전기 기록이 없는 올킬은 기록된 올킬의 평균(5판 미만이면 1개)으로 본다.
export const GENS = 5;
export const KILLER_WEIGHT = 0.6; // 종합 점수에서 킬러 점수 비중
const DEFAULT_GENS_LEFT = 1;
const MIN_GEN_RECORDS = 5;
const hasGens = (g) => Number.isInteger(g.gensLeft);
const isAllKill = (g) => killsOf(g) === SURVIVORS_PER_GAME;
const killerShare = (g, gensLeft) => (killsOf(g) + (isAllKill(g) ? gensLeft / GENS : 0)) / (SURVIVORS_PER_GAME + 1);

function credits(g, team, gensLeft) {
  const base = 1 - killerShare(g, gensLeft);
  const full = g.survivors.length === team.length;
  for (const s of g.survivors) {
    s._esc = isEscaped(s) ? 1 : 0;
    s._cat = hasCats(s) ? CAT_KEYS.reduce((a, k) => a + CAT_WEIGHTS[k] * s.cats[k], 0) / CAT_MAX : null;
  }
  const ratios = (key, ok) => {
    if (!full || !g.survivors.every(ok)) return null;
    const mean = g.survivors.reduce((a, s) => a + s[key], 0) / team.length;
    return mean > 0 ? Object.fromEntries(g.survivors.map((s) => [s.player, s[key] / mean])) : null;
  };
  const bp = ratios('score', (s) => s.score > 0);
  const vote = ratios('votes', (s) => Number.isInteger(s.votes));
  // 카테고리 BP는 캡처를 보낸 사람끼리만 비교한다. 일부만 보냈으면 못 보낸 사람은 그 판에서 생존자 점수가 안 바뀐다
  // (킬러 쪽에는 팀 몫 그대로 반영). 2026-12-07 사용자 결정.
  const sent = full ? g.survivors.filter((s) => s._cat != null) : [];
  const partial = sent.length > 0 && sent.length < team.length;
  const skip = new Set(partial ? g.survivors.filter((s) => s._cat == null).map((s) => s.player) : []);
  const catMean = sent.reduce((a, s) => a + s._cat, 0) / (sent.length || 1);
  const cat = sent.length && catMean > 0 ? Object.fromEntries(sent.map((s) => [s.player, s._cat / catMean])) : null;
  // 탈출: 탈출 1, 사망 0을 팀 평균 대비 비율로. 아무도 탈출 못 했으면 모두 1(차이 없음).
  const esc = full ? (ratios('_esc', () => true) ?? Object.fromEntries(g.survivors.map((s) => [s.player, 1]))) : null;
  // 있는 항목끼리 비중을 다시 나눈다 (예: 투표 없으면 BP 77.8 : 탈출 22.2)
  const parts = [[cat ?? bp, CONTRIB_WEIGHTS.bloodpoints], [esc, CONTRIB_WEIGHTS.escape], [vote, CONTRIB_WEIGHTS.votes]].filter(([x]) => x);
  const total = parts.reduce((a, [, w]) => a + w, 0);
  const out = {};
  for (const p of team) {
    const r = !skip.has(p) && total ? parts.reduce((a, [x, w]) => a + (w / total) * x[p], 0) : 1;
    out[p] = Math.min(1, Math.max(0, base + CONTRIB * (r - 1)));
  }
  return { out, skip };
}

export function ratings(data) {
  const games = [];
  const obs = []; // { p: 생존자, killer: 킬러 담당자, ch: 킬러 종류, y: 받은 몫 0~1 }
  const recorded = data.games.filter((g) => hasGens(g) && isAllKill(g));
  const defaultGens = recorded.length >= MIN_GEN_RECORDS ? recorded.reduce((a, g) => a + g.gensLeft, 0) / recorded.length : DEFAULT_GENS_LEFT;
  for (const g of data.games) {
    const team = survivorTeam(data, g);
    if (!team.length) continue;
    const killer = g.killer.player;
    const alive = SURVIVORS_PER_GAME - killsOf(g);
    games.push({ g, team, killer, alive });
    const ch = g.killer.character;
    const { out, skip } = credits(g, team, hasGens(g) ? g.gensLeft : defaultGens);
    for (const [p, y] of Object.entries(out)) obs.push({ p, killer, ch, y, w: isSimple(g) ? 1 : DETAIL_WEIGHT, skipS: skip.has(p) });
  }

  // C: 킬러 종류 보정 (강한 킬러일수록 +). 같은 킬 수라도 약한 킬러로 냈으면 킬러 담당자가 더 인정받고,
  // 강한 킬러 상대로 살아남은 생존자가 더 인정받는다. 출발점은 우리 티어표(killer-tiers.js)이고, 판이 적은 킬러는 티어 값 쪽으로 세게 당긴다.
  const S = {}, K = {}, C = {};
  const C0 = (ch) => (TIER_SCALE * TIER_VALUE[tierOf(ch)]) / ELO; // 티어표 출발값 (자연로그 단위)
  for (const o of obs) { S[o.p] ??= 0; K[o.killer] ??= 0; C[o.ch] ??= C0(o.ch); }
  let b = 0;
  const pred = (o) => sigmoid(b + S[o.p] - K[o.killer] - C[o.ch]);
  // 경사 상승으로 최대 사후 확률 추정 (변수가 수십 개뿐이라 순식간에 끝난다)
  const people = obs.reduce((a, o) => a + o.w, 0) || 1;
  for (let it = 0; it < ITER; it++) {
    const gS = {}, gK = {}, gC = {};
    let gb = 0;
    for (const p in S) gS[p] = -S[p] / PRIOR_SD ** 2;
    for (const p in K) gK[p] = -K[p] / PRIOR_SD ** 2;
    for (const c in C) gC[c] = -(C[c] - C0(c)) / CHAR_SD ** 2;
    for (const o of obs) {
      const r = o.w * (o.y - pred(o)); // 결과창 판은 DETAIL_WEIGHT배로 반영
      gb += r;
      if (!o.skipS) gS[o.p] += r; // 캡처를 못 보낸 생존자는 그 판으로 점수가 안 바뀜
      gK[o.killer] -= r;
      gC[o.ch] -= r;
    }
    b += (LR * 10 * gb) / people;
    for (const p in S) S[p] += LR * gS[p];
    for (const p in K) K[p] += LR * gK[p];
    for (const c in C) C[c] += LR_C * gC[c];
  }
  const toElo = (x) => RATING_BASE + x * ELO;

  // 생존자별 판수·탈출, 같이 뛴 동료별 "그 판에서 생존자 팀이 기대보다 더 산 인원" 평균
  const surv = {}, kil = {};
  for (const { g, team, killer, alive } of games) {
    const expected = team.reduce((a, p) => a + sigmoid(b + S[p] - K[killer] - C[g.killer.character]), 0);
    const extra = alive - expected;
    const recent = (data.matches.find((m) => m.id === g.match)?.date ?? '') >= SHOWN_GAMES_FROM;
    for (const p of team) {
      const e = (surv[p] ??= { player: p, games: 0, recentGames: 0, soloGames: 0, escapes: 0, voteGames: 0, votes: 0, mates: {} });
      e.games++;
      if (recent) e.recentGames++;
      const s = g.survivors.find((x) => x.player === p);
      if (s) { e.soloGames++; if (isEscaped(s)) e.escapes++; }
      if (Number.isInteger(s?.votes)) { e.voteGames++; e.votes += s.votes; }
      for (const q of team) {
        if (q === p) continue;
        const m = (e.mates[q] ??= { player: q, games: 0, extra: 0 });
        m.games++; m.extra += extra;
      }
    }
    const k = (kil[killer] ??= { player: killer, games: 0, kills: 0, genGames: 0, gensLeft: 0 });
    k.games++; k.kills += killsOf(g);
    if (hasGens(g)) { k.genGames++; k.gensLeft += g.gensLeft; }
  }
  const survivors = Object.values(surv).map((e) => ({
    ...e,
    rating: toElo(S[e.player]),
    mates: Object.values(e.mates).filter((m) => m.games >= 2)
      .map((m) => ({ player: m.player, games: m.games, avg: m.extra / m.games }))
      .sort((x, y) => y.avg - x.avg || y.games - x.games),
  })).sort((x, y) => y.rating - x.rating);
  const killers = Object.values(kil)
    .map((e) => ({ ...e, rating: toElo(K[e.player]), avgKills: e.kills / e.games, avgGensLeft: e.genGames ? e.gensLeft / e.genGames : null }))
    .sort((x, y) => y.rating - x.rating);
  // 킬러 종류 보정: 판수와 함께 Elo 눈금으로 (+면 강한 킬러)
  const charGames = {};
  for (const { g } of games) charGames[g.killer.character] = (charGames[g.killer.character] ?? 0) + 1;
  const characters = Object.entries(C).map(([name, c]) => ({ name, tier: tierOf(name), games: charGames[name], adj: c * ELO, base: TIER_SCALE * TIER_VALUE[tierOf(name)],
    // 예상 킬 수: 평균 실력(1000점) 생존자 4명 vs 평균 실력 킬러 담당자일 때 킬러 몫을 킬 수로 바꾼 값 (올킬 발전기 보너스 포함, 최대 4)
    expectedKills: Math.min(SURVIVORS_PER_GAME, Math.max(0,
      (SURVIVORS_PER_GAME + 1) * (1 - sigmoid(b - c)))) }))
    .sort((x, y) => y.adj - x.adj);

  // 종합 점수 = 킬러 점수 × KILLER_WEIGHT + 생존자 점수 × (1 − KILLER_WEIGHT).
  // 처음엔 반반이었으나 2026-12-07 사용자 요청으로 킬러 비중을 높였다. 한쪽 기록이 없으면 그쪽은 1000점으로 본다.
  const sBy = Object.fromEntries(survivors.map((e) => [e.player, e]));
  const kBy = Object.fromEntries(killers.map((e) => [e.player, e]));
  const overall = [...new Set([...Object.keys(sBy), ...Object.keys(kBy)])].map((p) => {
    const sr = sBy[p]?.rating ?? RATING_BASE, kr = kBy[p]?.rating ?? RATING_BASE;
    return { player: p, rating: KILLER_WEIGHT * kr + (1 - KILLER_WEIGHT) * sr, survivor: sr, killer: kr,
      survivorGames: sBy[p]?.games ?? 0, recentSurvivorGames: sBy[p]?.recentGames ?? 0, killerGames: kBy[p]?.games ?? 0 };
  }).sort((x, y) => y.rating - x.rating);
  return { overall, survivors, killers, characters, baseEscape: sigmoid(b) };
}
