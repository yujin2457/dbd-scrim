// 내전 일정과 한 판의 집계. 디스코드와 무관한 순수 로직이라 테스트하기 쉽다.
//
// 비밀 유지 원칙
// - 누가 누구를 찍었는지는 어디에도 남기지 않는다. 후보(칸)별 표 수만 더한다.
// - 중복 투표를 막으려고 "이미 투표한 칸" 목록만 메모리에 둔다. 파일로는 저장하지 않는다.
// - 사람은 "칸(slot)"으로 다룬다. 시험 모드에서 한 사람이 여러 칸을 맡아도 칸끼리 구분된다.

export const GAME_COUNT = 8;

/** k번째 판(0~7) → { set: 1~4, side: '선공'|'후공' }. 선공 = 선공 팀 킬러, 후공 = 후공 팀 킬러 */
export function gameInfo(k) {
  return { set: Math.floor(k / 2) + 1, side: k % 2 === 0 ? '선공' : '후공' };
}

export const gameLabel = (k) => {
  const { set, side } = gameInfo(k);
  return `${set}세트 ${side}`;
};

/**
 * 내전 하나. first/second = 선공 팀·후공 팀 4명, 배열 순서 = 킬러 하는 세트 순서.
 * 사람은 {id, name}. id는 디스코드 사용자 ID.
 */
export class Scrim {
  constructor(date, first, second) {
    if (first.length !== 4 || second.length !== 4) throw new Error('팀마다 4명이어야 해요');
    this.date = date;
    this.first = first;
    this.second = second;
    this.games = new Map(); // k → Game
  }

  /** k번째 판의 킬러와 생존자. 생존자는 상대 팀 4명(팀 순서대로). */
  lineup(k) {
    const { set, side } = gameInfo(k);
    const [killerTeam, survivorTeam] = side === '선공' ? [this.first, this.second] : [this.second, this.first];
    return { killer: killerTeam[set - 1], survivors: survivorTeam };
  }

  /** 아직 시작 안 한 가장 앞 판 번호. 다 했으면 -1 */
  nextGame() {
    for (let k = 0; k < GAME_COUNT; k++) if (!this.games.has(k)) return k;
    return -1;
  }

  start(k) {
    const { killer, survivors } = this.lineup(k);
    const g = new Game(gameLabel(k), killer, survivors);
    Object.assign(g, gameInfo(k));
    this.games.set(k, g);
    return g;
  }
}

export class Game {
  constructor(label, killer, survivors) {
    if (survivors.length !== 4) throw new Error('생존자는 4명이어야 해요');
    this.label = label;
    this.killer = killer;
    this.survivors = survivors;
    this.votedSlots = new Set();
    this.counts = [0, 0, 0, 0];
    this.kills = undefined;
    this.gensLeft = undefined;
    this.character = undefined; // 킬러가 DM에서 고른 킬러 종류 (예: 원령)
    this.closed = false;
  }

  /** @returns {'ok'|'closed'|'self'|'already'|'bad'} */
  vote(voterSlot, targetSlot) {
    if (this.closed) return 'closed';
    if (![0, 1, 2, 3].includes(voterSlot) || ![0, 1, 2, 3].includes(targetSlot)) return 'bad';
    if (voterSlot === targetSlot) return 'self';
    if (this.votedSlots.has(voterSlot)) return 'already';
    this.votedSlots.add(voterSlot);
    this.counts[targetSlot]++;
    this.#checkDone();
    return 'ok';
  }

  /** 킬러 보고. 판이 마감된 뒤에도(내전 종료 전까지) 잘못 고른 것을 고칠 수 있다. @returns {'ok'|'bad'} */
  report(field, n) {
    const max = field === 'kills' ? 4 : field === 'gensLeft' ? 5 : -1;
    if (!(Number.isInteger(n) && n >= 0 && n <= max)) return 'bad';
    // 남은 발전기는 올킬(4킬)일 때만 고른다. 4킬이 아니게 고치면 지운다.
    if (field === 'gensLeft' && this.kills !== 4) return 'bad';
    if (field === 'kills' && n !== 4) this.gensLeft = undefined;
    this[field] = n;
    this.#checkDone();
    return 'ok';
  }

  #checkDone() {
    if (this.votedSlots.size === 4 && this.reported) this.closed = true;
  }

  /** 킬러 보고 끝: 킬 수를 골랐고, 올킬이면 남은 발전기까지 골랐다 */
  get reported() {
    return this.kills !== undefined && (this.kills !== 4 || this.gensLeft !== undefined);
  }

  close() {
    this.closed = true;
  }

  /** 응답한 사람 수 (생존자 투표 + 킬러 보고 완료), 최대 5 */
  get answered() {
    return this.votedSlots.size + (this.reported ? 1 : 0);
  }

  /** 기록에 붙여 넣을 한 줄. 예: "1세트 선공 (킬러 득규): 승훈 3, 경섭 1 · 3킬 · 남은 발전기 2" */
  summary() {
    const votes = this.survivors
      .map((s, i) => ({ name: s.name, n: this.counts[i] }))
      .filter((x) => x.n > 0)
      .sort((a, b) => b.n - a.n)
      .map((x) => `${x.name} ${x.n}`);
    const partial = this.votedSlots.size < 4 ? ` (${this.votedSlots.size}/4명 투표)` : '';
    const kills = this.kills !== undefined ? `${this.kills}킬` : '킬 수 미입력';
    const gens = this.kills !== 4 ? '' : this.gensLeft !== undefined ? ` · 남은 발전기 ${this.gensLeft}` : ' · 남은 발전기 미입력';
    const map = this.map ? ` · 맵 ${this.map}` : '';
    return `${this.label} (킬러 ${this.killer.name}${this.character ? `·${this.character}` : ''}): ${votes.length ? votes.join(', ') : '표 없음'}${partial} · ${kills}${gens}${map}`;
  }
}

/**
 * 콜드 게임 계산. 남은 판에서 상대 팀이 모두 4킬을 해도 못 따라오면 콜드 게임(동점은 콜드 아님).
 * 끝난 판 중 킬 수가 아직 안 들어온 판이 있으면 계산하지 않는다(null).
 * @param {Map<number, {kills?: number}>} games 판 번호 → 판
 * @param {number} next 지금 판 번호 (-1 이면 다 함)
 * @returns {null | {decided: 'A'|'B'} | {threat: {game: number, team: 'A'|'B', kills: number}}}
 */
export function coldStatus(games, next) {
  const score = { A: 0, B: 0 }, left = { A: 0, B: 0 };
  for (let k = 0; k < GAME_COUNT; k++) {
    const team = k % 2 === 0 ? 'A' : 'B';
    const g = games.get(k);
    if (g && g.kills !== undefined) score[team] += g.kills;
    else if (g) return null; // 킬 수 기다리는 중
    else left[team]++;
  }
  for (const [t, o] of [['A', 'B'], ['B', 'A']]) {
    if (score[t] > score[o] + 4 * left[o]) return { decided: t };
  }
  if (next < 0 || games.get(next)) return null;
  const t = next % 2 === 0 ? 'A' : 'B', o = t === 'A' ? 'B' : 'A';
  // 지금 판 킬러 팀(t)이 need킬 이상이면 t 팀 콜드승
  // 지금 판 킬러 팀(t)이 max킬 이하면 상대(o) 팀 콜드승 (t 팀 남은 판을 다 4킬 해도 못 따라잡음)
  const threats = [];
  const need = score[o] + 4 * left[o] - score[t] + 1;
  if (need >= 1 && need <= 4) threats.push({ game: next, team: t, kills: need, low: false });
  const max = score[o] - score[t] - 4 * (left[t] - 1) - 1;
  if (max >= 0 && max <= 3) threats.push({ game: next, team: o, kills: max, low: true });
  return threats.length ? { threats } : null;
}
