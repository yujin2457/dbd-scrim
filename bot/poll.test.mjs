import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game, Scrim, gameLabel } from './poll.mjs';

const P = (name) => ({ id: name, name });
const A = ['준영', '경섭', '종석', '요한'].map(P);
const B = ['득규', '영재', '대훈', '승훈'].map(P);

test('세트·선후공 순서와 판마다 킬러·생존자', () => {
  const s = new Scrim('2026-12-07', A, B);
  assert.deepEqual([0, 1, 2, 7].map(gameLabel), ['1세트 선공', '1세트 후공', '2세트 선공', '4세트 후공']);
  assert.equal(s.lineup(0).killer.name, '준영');
  assert.deepEqual(s.lineup(0).survivors.map((p) => p.name), ['득규', '영재', '대훈', '승훈']);
  assert.equal(s.lineup(1).killer.name, '득규');
  assert.deepEqual(s.lineup(1).survivors.map((p) => p.name), ['준영', '경섭', '종석', '요한']);
  assert.equal(s.lineup(6).killer.name, '요한');
  assert.equal(s.lineup(7).killer.name, '승훈');
  assert.equal(s.nextGame(), 0);
  s.start(0);
  assert.equal(s.nextGame(), 1);
});

test('생존자는 본인 제외 1표, 킬러 보고까지 끝나면 마감', () => {
  const g = new Scrim('d', A, B).start(0);
  assert.equal(g.vote(0, 0), 'self');
  assert.equal(g.vote(0, 1), 'ok');
  assert.equal(g.vote(0, 2), 'already');
  g.vote(1, 0); g.vote(2, 0); g.vote(3, 0);
  assert.equal(g.closed, false); // 킬러 보고 전
  assert.equal(g.answered, 4);
  assert.equal(g.report('kills', 5), 'bad');
  assert.equal(g.report('gensLeft', 2), 'bad'); // 올킬 아니면 발전기 못 고름
  assert.equal(g.report('kills', 3), 'ok');
  assert.equal(g.closed, true); // 올킬 아니면 킬 수만으로 끝
  assert.equal(g.summary(), '1세트 선공 (킬러 준영): 득규 3, 영재 1 · 3킬');
  assert.equal(g.report('kills', 2), 'ok'); // 마감 뒤에도 킬러는 고칠 수 있음
  assert.equal(g.summary(), '1세트 선공 (킬러 준영): 득규 3, 영재 1 · 2킬');
  assert.equal(g.vote(0, 2), 'closed');
});

test('올킬이면 남은 발전기까지 골라야 마감, 킬 수를 바꾸면 발전기 지움', () => {
  const g = new Scrim('d', A, B).start(0);
  g.vote(0, 1); g.vote(1, 0); g.vote(2, 0); g.vote(3, 0);
  assert.equal(g.report('kills', 4), 'ok');
  assert.equal(g.closed, false);
  assert.equal(g.answered, 4);
  assert.equal(g.report('gensLeft', 2), 'ok');
  assert.equal(g.closed, true);
  assert.equal(g.summary(), '1세트 선공 (킬러 준영): 득규 3, 영재 1 · 4킬 · 남은 발전기 2');
  const h = new Scrim('d', A, B).start(0);
  h.report('kills', 4); h.report('gensLeft', 3); h.report('kills', 3);
  assert.equal(h.gensLeft, undefined);
});

test('일찍 마감하면 빠진 것을 적음', () => {
  const g = new Scrim('d', A, B).start(1);
  g.vote(2, 3);
  g.close();
  assert.equal(g.summary(), '1세트 후공 (킬러 득규): 요한 1 (1/4명 투표) · 킬 수 미입력');
});

test('누가 누구를 찍었는지는 남지 않음: 투표한 칸 목록과 칸별 표 수만', () => {
  const g = new Game('x', B[0], A);
  g.vote(0, 1);
  assert.deepEqual([...g.votedSlots], [0]);
  assert.deepEqual(g.counts, [0, 1, 0, 0]);
});

test('시험 모드: 한 사람이 여러 칸을 맡아도 칸별로 따로 투표', () => {
  const me = P('나');
  const s = new Scrim('d', [me, me, me, me], [me, me, me, me]);
  const g = s.start(0);
  for (const [v, t] of [[0, 1], [1, 0], [2, 0], [3, 0]]) assert.equal(g.vote(v, t), 'ok');
  assert.deepEqual(g.counts, [3, 1, 0, 0]);
});
