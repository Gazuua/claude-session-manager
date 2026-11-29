'use strict';
/* 점검 당기기 (engine/pace.js): 지금 한 번 더 (몰려 와도 한 번 · 돌고 있는 점검이 끝난 뒤에) · 조금 뒤 (더 이른 예약이 이긴다) */
const test = require('node:test');
const assert = require('node:assert/strict');
const { Pacer } = require('../src/engine/pace.js');

/** 가짜 시계 · 가짜 타이머: soon 은 모아 두었다가 flush 로 · later 는 timers 에 */
function rig() {
  let t = 1000;
  const soon = [];
  const timers = [];
  let ticks = 0;
  let cur = null; // 돌고 있는 점검
  const p = new Pacer({
    tick: async () => {
      ticks++;
    },
    ticking: () => cur,
    soon: (fn) => soon.push(fn),
    later: (fn, ms) => {
      const h = { fn, ms, at: t + ms, cleared: false };
      timers.push(h);
      return h;
    },
    clear: (h) => {
      if (h) h.cleared = true;
    },
    now: () => t,
  });
  const flush = async () => {
    while (soon.length) await soon.shift()();
  };
  return { p, timers, flush, ticks: () => ticks, setCur: (v) => (cur = v), advance: (ms) => (t += ms) };
}

test('kick: 몰려 와도 점검은 한 번 · 돈 뒤에는 다시 받는다', async () => {
  const x = rig();
  x.p.kick();
  x.p.kick();
  x.p.kick();
  await x.flush();
  assert.equal(x.ticks(), 1);
  x.p.kick();
  await x.flush();
  assert.equal(x.ticks(), 2);
});

test('kick: 돌고 있는 점검이 있으면 그것이 끝난 뒤에 한 번 더 돈다 (그 점검은 이 요청을 못 봤을 수 있다)', async () => {
  const x = rig();
  let done;
  x.setCur(new Promise((resolve) => (done = resolve)));
  x.p.kick();
  const flushing = x.flush();
  await new Promise((r) => setImmediate(r));
  assert.equal(x.ticks(), 0, '끝나기 전에는 돌지 않는다');
  x.p.kick(); // 기다리는 동안 온 것은 같은 한 번에 들어간다
  x.setCur(null);
  done();
  await flushing;
  assert.equal(x.ticks(), 1);
  // 실패한 점검 뒤에도 돈다
  x.setCur(Promise.reject(new Error('x')));
  x.p.kick();
  await x.flush();
  assert.equal(x.ticks(), 2);
});

test('wake: ms 뒤에 점검 · 더 이른 예약이 있으면 그대로 · 더 이른 부탁이 오면 바꾼다', async () => {
  const x = rig();
  x.p.wake(5000);
  x.p.wake(9000);
  assert.deepEqual(x.timers.map((h) => [h.ms, h.cleared]), [[5000, false]], '늦은 부탁은 버린다');
  x.p.wake(1000);
  assert.deepEqual(x.timers.map((h) => [h.ms, h.cleared]), [[5000, true], [1000, false]], '이른 부탁이 이긴다');
  x.advance(1000);
  x.timers[1].fn();
  await x.flush();
  assert.equal(x.ticks(), 1);
  x.p.wake(-50);
  assert.equal(x.timers.at(-1).ms, 0, '지난 때는 바로');
  x.p.stop();
  assert.equal(x.timers.at(-1).cleared, true);
});
