'use strict';
/* 2026-11-12 코드 리뷰에서 고친 것 (docs/REVIEW.md) */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { Restarter } = require('../src/engine/restarter.js');
const { planFor } = require('../src/claude/launchplan.js');
const { sessionFile, uuid } = require('./helpers.js');
const { makeMonitor } = require('./kit.js');

const WS = 'C:\\w';
const T0 = Date.parse('2026-11-12T00:00:00Z');

function world(t, { query, kill } = {}) {
  const w = makeMonitor(t, {
    slots: [
      { id: 'a', title: 'hyper_hq-a', dir: 'a' },
      { id: 'b', title: 'b', dir: 'b' },
    ],
    config: { workspace: WS, dryRun: false },
    now: T0,
    ppid: (pid) => (pid === 100 ? process.pid : 1),
    ...(query ? { procQuery: query } : {}),
    ...(kill ? { kill } : {}),
  });
  return { mon: w.mon, events: w.events, state: w.state, home: w.home, cfg: w.cfg, setNow: w.setNow };
}

test('래퍼 등록 때 시작 시각을 못 읽었으면 다음 점검에서 다시 읽는다 (기존 탭으로 보이지 않게)', async (t) => {
  let fail = true;
  const query = async (pids) => {
    if (fail) throw new Error('powershell busy');
    return new Map(pids.map((p) => [p, { start: '134389000000000777', name: 'node', ppid: 1 }]));
  };
  const w = world(t, { query });
  await w.mon.wrappers.adopt('a', process.pid); // 이 테스트 프로세스를 래퍼로 친다 (살아 있는 pid)
  assert.equal(w.state.slots.a.wrapperStart, null, '그 순간 실패');
  fail = false;
  await w.mon.tick();
  assert.equal(w.state.slots.a.wrapperStart, '134389000000000777', '다음 점검에서 다시 읽음');
});

test('빼기 · 세션도 종료: 끄기가 실패하면 종료 의도를 거두고 목록에서도 빼지 않는다', async (t) => {
  const kill = async () => Promise.reject(Object.assign(new Error('x'), { code: 'EACCES' }));
  const query = async (pids) =>
    new Map(pids.map((p) => [p, p === 100 ? { start: '134388269599407281', name: 'claude', ppid: process.pid } : { start: '134389000000000777', name: 'node', ppid: 1 }]));
  const w = world(t, { query, kill });
  sessionFile(w.home, { pid: 100, sessionId: uuid(), cwd: path.join(WS, 'b'), status: 'idle' });
  w.state.slots.b = { wrapperPid: process.pid, wrapperStart: '134389000000000777', claudePid: 100 };
  await w.mon.tick();
  assert.equal(w.mon.snap.slots.find((v) => v.id === 'b').wrapper, true);
  assert.deepEqual(await w.mon.removeSlot('b', { stopSession: true }), { ok: false, status: 500, error: 'kill' });
  assert.equal(w.state.slots.b.stopIntent, undefined, '종료 의도를 남기지 않는다');
  assert.ok(w.mon.slots.some((s) => s.id === 'b'), '목록에 그대로');
  assert.ok(w.events.read({ limit: 10 }).some((e) => e.action === '빼기 실패'));
});

test('실행 계획에 슬롯 이름(title)을 담는다 — 래퍼가 탭 제목을 id 가 아니라 이름으로', (t) => {
  const w = world(t);
  const p = planFor({ cfg: w.cfg, slots: w.mon.slots, state: w.state, slotId: 'a', phase: 'start' });
  assert.equal(p.action, 'run');
  assert.equal(p.title, 'hyper_hq-a');
});

test('재시작 한 시간 횟수 제한 경고는 한 시간에 한 번씩 다시 낸다 (처음 한 번만이 아니라)', () => {
  const ev = [];
  let now = T0;
  const st = { restartHistory: [] };
  const m = {
    cfg: { restartLimits: { minIntervalMin: 0, maxPerHour: 1 }, dryRun: false, restartGapSec: 0, idleDebounceSec: 0 },
    slots: [{ id: 'a' }],
    state: { slots: { a: st } },
    events: { append: (e) => ev.push(e.action) },
    now: () => now,
    save: () => {},
    launchedAt: new Map(),
  };
  const r = new Restarter({ monitor: m, kill: async () => {}, query: async () => new Map(), readSession: () => null });
  const snap = { slots: [{ id: 'a', tab: true, running: false, wrapper: false }] };
  st.restartHistory = [now - 10e3];
  r.runJob({ id: 'j1', slot: 'a', reason: 'x', firstInput: 'resume', user: false }, snap);
  assert.deepEqual(ev, ['재시작 멈춤']);
  now += 30 * 60e3;
  st.restartHistory = [now - 10e3];
  r.runJob({ id: 'j2', slot: 'a', reason: 'x', firstInput: 'resume', user: false }, snap);
  assert.deepEqual(ev, ['재시작 멈춤'], '한 시간 안에는 다시 안 냄');
  now += 31 * 60e3;
  st.restartHistory = [now - 10e3];
  r.runJob({ id: 'j3', slot: 'a', reason: 'x', firstInput: 'resume', user: false }, snap);
  assert.deepEqual(ev, ['재시작 멈춤', '재시작 멈춤'], '한 시간이 지나면 다시');
});
