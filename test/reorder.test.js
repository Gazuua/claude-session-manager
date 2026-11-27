'use strict';
/* 순서 끌기 계산 (web/js/reorder.js · hyper_hq navDrag.ts 를 옮긴 것 · SPEC 12.6): 놓일 자리 · 비켜날 거리 · 빈칸 위치 · 목록 안에 가둠
 * 화면 모듈(ES 모듈)이라 state.js 가져오기만 빼고 읽는다 (브라우저 없이) */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

async function load() {
  const src = fs.readFileSync(path.join(__dirname, '..', 'web', 'js', 'reorder.js'), 'utf8').replace("import { ui } from './state.js';", 'const ui = { ordering: true };');
  return import(`data:text/javascript;base64,${Buffer.from(src).toString('base64')}`);
}

// 높이 56 인 줄 넷 (위쪽 0 · 56 · 112 · 168)
const S = { tops: [0, 56, 112, 168], heights: [56, 56, 56, 56] };

test('놓일 자리: 반 줄만 넘어도 바뀐다 · 위아래 모두 · 제자리', async () => {
  const r = await load();
  assert.equal(r.dropIndex(S, 0, 0), 0);
  assert.equal(r.dropIndex(S, 0, 27), 0, '아래 끝(83)이 다음 줄 가운데(84)를 아직 안 넘음');
  assert.equal(r.dropIndex(S, 0, 29), 1);
  assert.equal(r.dropIndex(S, 0, 168), 3);
  assert.equal(r.dropIndex(S, 3, 140), 3);
  assert.equal(r.dropIndex(S, 3, 139), 2, '위 끝이 윗줄 가운데(140)를 넘음');
  assert.equal(r.dropIndex(S, 3, 0), 0);
});

test('비켜날 거리 · 빈칸 위치 · 목록 안에 가둠 · 옮기기', async () => {
  const r = await load();
  assert.deepEqual([0, 1, 2, 3].map((i) => r.shiftOf(S, 0, 2, i)), [0, -56, -56, 0], '아래로 끌면 사이 줄이 위로');
  assert.deepEqual([0, 1, 2, 3].map((i) => r.shiftOf(S, 3, 1, i)), [0, 56, 56, 0], '위로 끌면 사이 줄이 아래로');
  assert.equal(r.slotTop(S, 0, 2), 112);
  assert.equal(r.slotTop(S, 3, 1), 56);
  assert.equal(r.clampTop(S, 1, -40), 0);
  assert.equal(r.clampTop(S, 1, 999), 168);
  assert.deepEqual(r.moveAt(['a', 'b', 'c', 'd'], 0, 2), ['b', 'c', 'a', 'd']);
  assert.deepEqual(r.moveAt(['a', 'b', 'c', 'd'], 3, 0), ['d', 'a', 'b', 'c']);
});
