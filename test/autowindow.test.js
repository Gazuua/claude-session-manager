'use strict';
/* 자동 압축 기준 auto 의 실제 크기 (claude/autowindow.js · SPEC 14.2 · FINDINGS 10.88) */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { savedWindows, autoWindow } = require('../src/claude/autowindow.js');
const { fakeHome } = require('./helpers.js');

test('auto = 40만 · 2.1.334 전은 100만 · 40만을 넘긴 대화는 100만', () => {
  assert.equal(autoWindow({ version: '2.1.358', ctx: 309_000 }), 400_000);
  assert.equal(autoWindow({ version: '2.1.334' }), 400_000);
  assert.equal(autoWindow({ version: '2.1.333', ctx: 309_000 }), 1_000_000);
  assert.equal(autoWindow({ version: '2.1.358', ctx: 400_001 }), 1_000_000);
  assert.equal(autoWindow(), 400_000, '버전을 모르면 지금 것으로');
});

test('탭에서 /autocompact 로 저장한 크기: 그 모델의 것 → 모두의 것 → auto', () => {
  const at = (saved, model = 'Opus 5.6') => autoWindow({ version: '2.1.358', model, ctx: 1, saved });
  assert.equal(at({ all: null, models: { 'Opus 5.6': 1_000_000 } }), 1_000_000);
  assert.equal(at({ all: null, models: { 'Opus 5.6': 1_000_000 } }, 'Fable 5.2'), 400_000);
  assert.equal(at({ all: 200_000, models: {} }), 200_000);
  assert.equal(at({ all: 200_000, models: { 'Opus 5.6': 'auto' } }), 400_000, '모델의 auto 가 모두의 크기보다 앞선다');
});

test('settings.json 읽기: 크기만 · 이상한 값 · 깨진 파일은 없는 것으로 · 바뀌면 다시 읽는다', (t) => {
  const home = fakeHome(t);
  const file = path.join(home, 'settings.json');
  const none = { all: null, models: {} };
  assert.deepEqual(savedWindows(home), none);
  fs.writeFileSync(file, JSON.stringify({ modelSettings: { 'claude-opus-5-5': { autoCompactWindow: 'auto' }, 'claude-opus-5-6[1m]': { autoCompactWindow: 1_000_000, effortLevel: 'xhigh' }, 'claude-fable-5-2': {}, 'claude-sonnet-5-6': { autoCompactWindow: 5 }, x: null } }));
  assert.deepEqual(savedWindows(home), { all: null, models: { 'Opus 5.5': 'auto', 'Opus 5.6': 1_000_000 } });
  fs.writeFileSync(file, JSON.stringify({ autoCompactWindow: 2_000_000 }));
  assert.deepEqual(savedWindows(home), { all: 1_000_000, models: {} }, '모델의 문맥 창보다 클 수 없다');
  fs.writeFileSync(file, '{ "autoCompactWindow": 2000');
  assert.deepEqual(savedWindows(home), { all: 1_000_000, models: {} }, '쓰는 중에 읽으면 앞의 값');
  fs.rmSync(file);
  assert.deepEqual(savedWindows(home), none);
});
