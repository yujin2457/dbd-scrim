import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Poll } from './poll.mjs';

const four = [
  { id: 'a', name: '승훈' },
  { id: 'b', name: '득규' },
  { id: 'c', name: '영재' },
  { id: 'd', name: '대훈' },
];

test('본인 제외 1인 1표, 4명이 다 하면 마감', () => {
  const p = new Poll('1', '1세트 선공', four);
  assert.equal(p.vote('a', 'a'), 'self');
  assert.equal(p.vote('x', 'a'), 'not-survivor');
  assert.equal(p.vote('a', 'z'), 'bad-target');
  assert.equal(p.vote('b', 'a'), 'ok');
  assert.equal(p.vote('b', 'c'), 'already');
  assert.equal(p.vote('c', 'a'), 'ok');
  assert.equal(p.vote('d', 'a'), 'ok');
  assert.equal(p.closed, false);
  assert.equal(p.vote('a', 'b'), 'ok');
  assert.equal(p.closed, true);
  assert.equal(p.vote('a', 'c'), 'closed');
  assert.equal(p.summary(), '1세트 선공: 승훈 3, 득규 1');
});

test('일찍 마감하면 투표 인원을 함께 적음', () => {
  const p = new Poll('2', '2세트 후공', four);
  p.vote('a', 'c');
  p.close();
  assert.equal(p.summary(), '2세트 후공: 영재 1 (1/4명 투표)');
});

test('투표자와 후보의 짝은 남지 않음: 투표한 사람 목록과 후보별 표 수만 있음', () => {
  const p = new Poll('3', '3세트 선공', four);
  p.vote('a', 'b');
  assert.deepEqual([...p.voted], ['a']);
  assert.deepEqual([...p.counts.values()], [0, 1, 0, 0]);
});

test('생존자 4명이 아니면 거부', () => {
  assert.throws(() => new Poll('4', 'x', four.slice(0, 3)));
  assert.throws(() => new Poll('4', 'x', [four[0], four[0], four[1], four[2]]));
});

test('남은 발전기도 결과 줄에 같이', () => {
  const p = new Poll('5', '1세트 후공', four, 2);
  p.vote('a', 'b'); p.vote('b', 'a'); p.vote('c', 'b'); p.vote('d', 'b');
  assert.equal(p.summary(), '1세트 후공: 득규 3, 승훈 1 · 남은 발전기 2');
  assert.equal(new Poll('6', 'x', four, 0).gensLeft, 0);
  assert.throws(() => new Poll('7', 'x', four, 6));
});
