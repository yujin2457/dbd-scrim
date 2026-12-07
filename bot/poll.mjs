// 추천 투표 한 판의 집계. 디스코드와 무관한 순수 로직이라 테스트하기 쉽다.
//
// 비밀 유지 원칙
// - 누가 누구를 찍었는지는 어디에도 남기지 않는다. 후보별 표 수(counts)만 더한다.
// - 중복 투표를 막으려고 "이미 투표한 사람" 목록(voted)만 메모리에 둔다. 파일로는 저장하지 않는다.

export class Poll {
  /**
   * @param {string} id
   * @param {string} label 예: "1세트 선공"
   * @param {{id: string, name: string}[]} survivors 생존자 4명
   * @param {number} [gensLeft] 게임이 끝났을 때 남은 발전기 0~5 (기록 필드 gensLeft)
   */
  constructor(id, label, survivors, gensLeft) {
    if (gensLeft !== undefined && !(Number.isInteger(gensLeft) && gensLeft >= 0 && gensLeft <= 5))
      throw new Error('남은 발전기는 0~5개예요');
    if (survivors.length !== 4) throw new Error('생존자는 4명이어야 해요');
    if (new Set(survivors.map((s) => s.id)).size !== 4) throw new Error('생존자 4명이 서로 달라야 해요');
    this.id = id;
    this.label = label;
    this.survivors = survivors;
    this.voted = new Set();
    this.counts = new Map(survivors.map((s) => [s.id, 0]));
    this.gensLeft = gensLeft;
    this.closed = false;
  }

  /** @returns {'ok'|'closed'|'not-survivor'|'self'|'already'|'bad-target'} */
  vote(voterId, targetId) {
    if (this.closed) return 'closed';
    if (!this.counts.has(voterId)) return 'not-survivor';
    if (!this.counts.has(targetId)) return 'bad-target';
    if (voterId === targetId) return 'self';
    if (this.voted.has(voterId)) return 'already';
    this.voted.add(voterId);
    this.counts.set(targetId, this.counts.get(targetId) + 1);
    if (this.voted.size === this.survivors.length) this.closed = true;
    return 'ok';
  }

  close() {
    this.closed = true;
  }

  get votedCount() {
    return this.voted.size;
  }

  /** 기록에 붙여 넣을 한 줄. 예: "1세트 선공: 승훈 3, 득규 1 · 남은 발전기 2" (0표는 생략) */
  summary() {
    const parts = this.survivors
      .map((s) => ({ name: s.name, n: this.counts.get(s.id) }))
      .filter((x) => x.n > 0)
      .sort((a, b) => b.n - a.n)
      .map((x) => `${x.name} ${x.n}`);
    const tail = this.votedCount < this.survivors.length ? ` (${this.votedCount}/4명 투표)` : '';
    const gens = this.gensLeft !== undefined ? ` · 남은 발전기 ${this.gensLeft}` : '';
    return `${this.label}: ${parts.length ? parts.join(', ') : '표 없음'}${tail}${gens}`;
  }
}
