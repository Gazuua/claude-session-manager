'use strict';
/* 자동 감지 · 복귀 (SPEC 7 · 수용 기준 A3 · A4 · A12 · A15) — 가짜 ~/.claude 의 기록 줄로 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { sessionFile, writeJsonl, appendJsonl, transcriptPath, uuid, L } = require('./helpers.js');
const { makeMonitor } = require('./kit.js');
const { accountLimits } = require('../src/lib/limits.js');

const T0 = Date.parse('2026-11-12T00:00:00Z');
const RESET = 1794628800; // 2026-11-14 13:00 KST

function setup(t, { autoSwitch = true, mode = 'fable', probe = 'blocked' } = {}) {
  const ws = 'C:\\w';
  const probes = [];
  let probeResult = probe;
  const w = makeMonitor(t, {
    slots: [
      { id: 'a1', title: 'a1', dir: 'a1' },
      { id: 'a2', title: 'a2', dir: 'a2' },
      { id: 'fx', title: 'fx', dir: 'fx' },
    ],
    config: { workspace: ws, dryRun: true },
    now: T0,
    state: { mode, autoSwitch },
    probe: async () => {
      probes.push(w.getNow());
      return { result: probeResult, detail: probeResult, ms: 300, at: w.getNow() };
    },
  });
  w.mon.slots[2].model = 'fable'; // Fable 고정
  const sid = { a1: uuid(), a2: uuid(), fx: uuid() };
  for (const [i, id] of ['a1', 'a2', 'fx'].entries()) {
    sessionFile(w.home, { pid: 100 + i, sessionId: sid[id], cwd: path.join(ws, id), status: 'idle', startedAt: T0 - 3600e3 });
    writeJsonl(transcriptPath(w.home, path.join(ws, id), sid[id]), [L.assistant(T0 - 1800e3, 'claude-fable-5-2')]);
  }
  const add = (id, lines) => appendJsonl(transcriptPath(w.home, path.join(ws, id), sid[id]), lines);
  const settle = () => new Promise((r) => setImmediate(r));
  return { mon: w.mon, events: w.events, probes, add, settle, setNow: w.setNow, now: w.getNow, setProbe: (v) => (probeResult = v), state: w.state };
}

const actions = (events) => events.read({ limit: 200 }).map((e) => e.action).reverse();

test('A3: 새 Fable 한도 오류 → Opus 로 전환 · 복귀 예정 = resetsAt · 「자동」 슬롯만 적용 대기 이유', async (t) => {
  const s = setup(t);
  await s.mon.tick();
  s.setNow(T0 + 15e3);
  s.add('a1', [L.fableLimit(T0 + 10e3, RESET)]);
  await s.mon.tick();
  assert.equal(s.state.mode, 'opus');
  assert.equal(s.state.modeReason, 'auto-limit');
  assert.equal(s.state.fableBlockedUntil, RESET * 1000);
  assert.equal(s.state.lastLimitEvent.slot, 'a1');
  assert.equal(s.state.slots.a1.pendingReason, '모델 전환(Fable → Opus)');
  assert.equal(s.state.slots.a2.pendingReason, '모델 전환(Fable → Opus)');
  assert.equal(s.state.slots.fx, undefined, 'Fable 고정 슬롯은 전환되지 않는다');
  const sw = s.events.read({ kind: 'switch' }).find((e) => e.action === '전환 · Fable → Opus');
  assert.match(sw.text, /^a1 한도 · 복귀 2026-11-14 \(토\) 13:00$/);
});

test('한꺼번에 몰린 한도(계정 단위)는 전환 한 번 · 감지는 처음 걸린 슬롯', async (t) => {
  const s = setup(t);
  await s.mon.tick();
  s.setNow(T0 + 60e3);
  s.add('a2', [L.fableLimit(T0 + 10e3, RESET)]);
  s.add('a1', [L.fableLimit(T0 + 30e3, RESET)]);
  s.add('fx', [L.fableLimit(T0 + 40e3, RESET)]);
  await s.mon.tick();
  assert.equal(actions(s.events).filter((a) => a === '전환 · Fable → Opus').length, 1);
  assert.equal(actions(s.events).filter((a) => a === 'Fable 한도').length, 3);
  assert.equal(s.state.lastLimitEvent.slot, 'a2');
});

test('기록 줄 하나를 처리하다 오류가 나도 같은 점검의 남은 줄은 처리한다 — 읽은 자리는 이미 넘어갔다 (2026-12-02 리뷰)', async (t) => {
  const s = setup(t);
  await s.mon.tick();
  const real = s.mon.mode.onFableLimit.bind(s.mon.mode);
  let failed = 0;
  s.mon.mode.onFableLimit = (id, rec) => {
    if (!failed++) throw Object.assign(new Error('x'), { code: 'EBUSY' });
    return real(id, rec);
  };
  s.setNow(T0 + 60e3);
  s.add('a2', [L.fableLimit(T0 + 10e3, RESET)]);
  s.add('a1', [L.fableLimit(T0 + 30e3, RESET)]);
  await s.mon.tick();
  assert.deepEqual([s.state.mode, s.state.lastLimitEvent.slot], ['opus', 'a1'], '남은 줄(a1 한도)로 전환한다');
  assert.ok(s.events.read({ level: 'warn' }).some((e) => e.action === '기록 처리 오류' && e.text === 'EBUSY'));
});

test('A12: 자동 전환이 꺼져 있으면 감지 · 알림만 · 다시 켜면 바로 전환', async (t) => {
  const s = setup(t, { autoSwitch: false });
  await s.mon.tick();
  s.setNow(T0 + 15e3);
  s.add('a1', [L.fableLimit(T0 + 10e3, RESET)]);
  const snap = await s.mon.tick();
  assert.equal(s.state.mode, 'fable');
  assert.equal(snap.mode.blocked, true, '화면에는 Fable 한도');
  assert.ok(actions(s.events).includes('Fable 한도'));
  assert.ok(!actions(s.events).includes('전환 · Fable → Opus'));
  s.mon.mode.setAutoSwitch(true);
  assert.equal(s.state.mode, 'opus', '다시 켜면 바로 재평가');
  assert.ok(actions(s.events).includes('자동 전환 켬'));
});

test('A4: 복귀 시각 + 2분이 지나면 probe → 풀렸으면 Fable · 막혔으면 15분 뒤 다시', async (t) => {
  const s = setup(t, { mode: 'opus' });
  s.state.fableBlockedUntil = RESET * 1000;
  s.setNow(RESET * 1000 + 60e3); // 1분 지남 — 아직
  await s.mon.tick();
  assert.equal(s.probes.length, 0);
  s.setNow(RESET * 1000 + 2 * 60e3 + 1);
  await s.mon.tick();
  await s.settle();
  assert.equal(s.probes.length, 1);
  assert.equal(s.state.mode, 'opus', '막힘');
  assert.equal(s.state.nextProbeAt, s.now() + 15 * 60e3);
  s.setNow(s.now() + 10 * 60e3);
  await s.mon.tick();
  await s.settle();
  assert.equal(s.probes.length, 1, '15분 안에는 다시 안 함');
  s.setProbe('available');
  s.setNow(s.now() + 6 * 60e3);
  await s.mon.tick();
  await s.settle();
  assert.equal(s.probes.length, 2);
  assert.equal(s.state.mode, 'fable');
  assert.equal(s.state.modeReason, 'auto-reset');
  assert.equal(s.state.fableBlockedUntil, null);
  assert.ok(s.state.lastFableOkAt);
  assert.equal(s.state.slots.a1.pendingReason, '모델 전환(Opus → Fable)');
});

test('자동 전환이 꺼져 있으면 복귀 시각이 지나도 probe 하지 않고 「복귀 시각 지남」 — 한도를 봤을 때만 (손으로 고른 것뿐이면 알릴 일이 없다)', async (t) => {
  const s = setup(t, { mode: 'opus', autoSwitch: false });
  s.state.fableBlockedUntil = RESET * 1000;
  s.state.lastLimitEvent = { slot: 'a1', t: T0 - 60e3, resetsAt: RESET };
  s.setNow(RESET * 1000 + 30 * 60e3);
  const snap = await s.mon.tick();
  await s.settle();
  assert.equal(s.probes.length, 0);
  assert.equal(snap.mode.returnDue, true);
  assert.equal(s.state.mode, 'opus');
  // 한도 없이 손으로 고른 모델 (Sonnet 으로 계속 쓴다): 복귀 예정 시각이 지나도 알리지 않는다
  const h = setup(t, { mode: 'sonnet', autoSwitch: false });
  h.state.fableBlockedUntil = RESET * 1000;
  h.setNow(RESET * 1000 + 30 * 60e3);
  const snap2 = await h.mon.tick();
  assert.equal(snap2.mode.returnDue, false);
  assert.equal(snap2.mode.limited, false);
  assert.equal(h.state.mode, 'sonnet');
});

test('한도 때 모델을 Sonnet 으로 정해 두면: Fable 한도 → Sonnet · 풀리면 → Fable (자동 전환 · SPEC 7.3)', async (t) => {
  const s = setup(t, { probe: 'available' });
  s.state.fallbackModel = 'sonnet';
  await s.mon.tick();
  s.setNow(T0 + 15e3);
  s.add('a1', [L.fableLimit(T0 + 10e3, RESET)]);
  const snap = await s.mon.tick();
  assert.equal(s.state.mode, 'sonnet');
  assert.equal(s.state.modeReason, 'auto-limit');
  assert.equal(s.state.fableBlockedUntil, RESET * 1000);
  assert.equal(s.state.slots.a1.pendingReason, '모델 전환(Fable → Sonnet)');
  assert.equal(s.state.slots.fx, undefined, 'Fable 고정 슬롯은 전환되지 않는다');
  assert.deepEqual([snap.mode.mode, snap.mode.fallback, snap.mode.limited, snap.mode.returnDue], ['sonnet', 'sonnet', true, false]);
  // 복귀 시각이 지나면 확인하고 Fable 로
  s.setNow(RESET * 1000 + 30 * 60e3);
  await s.mon.tick();
  await s.settle();
  assert.equal(s.probes.length, 1);
  assert.equal(s.state.mode, 'fable');
  assert.equal(s.state.modeReason, 'auto-reset');
  assert.equal(s.state.slots.a1.pendingReason, '모델 전환(Sonnet → Fable)');
});

test('A15: 한도로 멈춘 Fable 고정 슬롯은 Fable 이 풀리면 「Fable 한도 풀림」으로 다시 띄운다', async (t) => {
  const s = setup(t, { mode: 'opus', probe: 'available' });
  s.state.fableBlockedUntil = RESET * 1000;
  s.setNow(T0 + 15e3);
  await s.mon.tick();
  s.add('fx', [L.fableLimit(T0 + 10e3, RESET)]);
  s.setNow(T0 + 30e3);
  let snap = await s.mon.tick();
  assert.equal(snap.slots.find((v) => v.id === 'fx').status, 'limit', '멈춰서 기다린다 (Opus 로 넘어가지 않음)');
  assert.equal(s.state.slots.fx, undefined);
  s.setNow(RESET * 1000 + 3 * 60e3);
  await s.mon.tick();
  await s.settle();
  assert.equal(s.state.mode, 'fable');
  assert.equal(s.state.slots.fx.forceRelaunch, true);
  assert.equal(s.state.slots.fx.pendingReason, 'Fable 한도 풀림');
});

test('이미 풀린 뒤에 보이는 옛 한도 오류는 무시한다 (lastFableOkAt 보다 앞)', async (t) => {
  const s = setup(t);
  s.state.lastFableOkAt = T0 + 20e3;
  await s.mon.tick();
  s.setNow(T0 + 30e3);
  s.add('a1', [L.fableLimit(T0 + 10e3, RESET)]);
  await s.mon.tick();
  assert.equal(s.state.mode, 'fable');
});

test('한도 직후 늦게 끝난 Fable 응답 하나로는 풀렸다고 보지 않는다 · 5분 넘어 받은 응답 뒤의 새 한도는 다시 감지 (막힌 Fable 로 전환 전 압축을 헛돌지 않게 · SPEC 8.2)', async (t) => {
  const s = setup(t);
  await s.mon.tick();
  s.setNow(T0 + 15e3);
  s.add('a1', [L.fableLimit(T0 + 10e3, RESET)]);
  let snap = await s.mon.tick();
  assert.deepEqual([s.state.mode, snap.mode.limited], ['opus', true]);
  // 한도 전에 보낸 요청이 30초 뒤에 끝났다
  s.setNow(T0 + 60e3);
  s.add('a2', [L.assistant(T0 + 40e3, 'claude-fable-5-2')]);
  snap = await s.mon.tick();
  assert.deepEqual([s.state.lastFableOkAt, snap.mode.limited], [T0 + 40e3, true], '늦게 끝난 응답 하나로 풀린 것이 아니다');
  // Fable 로 먼저 압축하다 Fable 한도로 실패 (몰린 한도 — 감지는 처음 것 그대로)
  s.setNow(T0 + 4 * 60e3);
  s.add('a2', [L.compactFail(T0 + 3 * 60e3)]);
  snap = await s.mon.tick();
  assert.deepEqual([s.state.lastLimitEvent.slot, s.state.lastLimitEvent.t, snap.mode.limited], ['a1', T0 + 10e3, true]);
  // 5분 넘어 Fable 로 응답을 받았다 → 풀렸다 · 그 뒤 10분 안에 또 걸리면 새로 감지한 것 (몰린 한도로 묻지 않는다)
  s.setNow(T0 + 7 * 60e3);
  s.add('a2', [L.assistant(T0 + 6.5 * 60e3, 'claude-fable-5-2')]);
  snap = await s.mon.tick();
  assert.equal(snap.mode.limited, false);
  s.setNow(T0 + 9 * 60e3);
  s.add('a1', [L.fableLimit(T0 + 8 * 60e3, RESET)]);
  snap = await s.mon.tick();
  assert.deepEqual([s.state.lastLimitEvent.slot, s.state.lastLimitEvent.t, snap.mode.limited], ['a1', T0 + 8 * 60e3, true]);
});

test('Fable 로 응답을 받으면 lastFableOkAt 을 남긴다 · 일반 한도는 모드를 바꾸지 않는다', async (t) => {
  const s = setup(t);
  await s.mon.tick();
  s.setNow(T0 + 30e3);
  s.add('a1', [L.assistant(T0 + 20e3, 'claude-fable-5-2'), L.generalLimit(T0 + 25e3)]);
  await s.mon.tick();
  assert.equal(s.state.lastFableOkAt, T0 + 20e3);
  assert.equal(s.state.lastOkAt, T0 + 20e3, '어느 모델이든 마지막으로 응답을 받은 때 (계정 한도가 풀렸는지 · lib/limits.js)');
  assert.equal(s.state.mode, 'fable');
  // 일반 한도는 계정의 일 (SPEC 7.7): 경고는 그 주기에 한 번 (세션 이름 없이 · 초기화 시각) · 세션마다는 「멈춤」 한 줄 (경고 아님)
  const warns = () => s.events.read({ level: 'warn' }).filter((e) => e.action === '세션 한도');
  assert.equal(warns().length, 1);
  assert.equal(warns()[0].slot, undefined);
  assert.match(warns()[0].text, /^초기화 \d{4}-\d{2}-\d{2} /);
  const cut = () => s.events.read({}).filter((e) => e.action === '멈춤');
  assert.deepEqual(cut().map((e) => [e.slot, e.text, e.level]), [['a1', '세션 한도', 'info']]);
  // 같은 한도에 다른 세션이 또 걸려도 경고는 다시 남기지 않는다
  s.setNow(T0 + 60e3);
  s.add('a2', [L.generalLimit(T0 + 50e3)]);
  await s.mon.tick();
  assert.equal(warns().length, 1);
  assert.equal(cut().length, 2);
  assert.ok(!s.events.read({}).some((e) => e.action === '한도'), '세션마다 「한도」로 남기지 않는다');
});

test('데몬이 도는 중에 새로 생긴 기록 파일(/clear · 새 대화)의 첫 줄이 Fable 한도여도 전환한다 · 지난 한도는 무시', async (t) => {
  const s = setup(t);
  await s.mon.tick(); // 기존 기록은 이미 따라가는 중
  // a1 탭에서 /clear → 새 sessionId · 새 기록 파일 · 첫 메시지가 바로 한도
  const home = s.mon.cfg.claudeHome;
  const fs = require('node:fs');
  const ws = 'C:\\w';
  const sidNew = uuid();
  fs.rmSync(path.join(home, 'sessions', '100.json'));
  sessionFile(home, { pid: 200, sessionId: sidNew, cwd: path.join(ws, 'a1'), status: 'idle', startedAt: T0 });
  writeJsonl(transcriptPath(home, path.join(ws, 'a1'), sidNew), [L.assistant(T0 - 60e3, 'claude-fable-5-2'), L.fableLimit(T0 + 5e3, RESET)]);
  s.setNow(T0 + 15e3);
  await s.mon.tick();
  assert.equal(s.state.mode, 'opus', '첫 읽기 안의 한도도 새 일로');
  assert.ok(actions(s.events).includes('전환 · Fable → Opus'));
  // 같은 파일을 다시 읽어도(재스캔) 이미 아는 한도라 두 번 남기지 않는다
  const n = actions(s.events).filter((a) => a === 'Fable 한도').length;
  s.mon.records.trackers.clear();
  s.setNow(T0 + 30e3);
  await s.mon.tick();
  assert.equal(actions(s.events).filter((a) => a === 'Fable 한도').length, n);
});

test('새 기록 파일 안의 지난 Fable 한도(이미 풀렸을 시각)는 전환하지 않는다', async (t) => {
  const s = setup(t);
  await s.mon.tick();
  const home = s.mon.cfg.claudeHome;
  const fs = require('node:fs');
  const ws = 'C:\\w';
  const sidOld = uuid();
  assert.ok(path.isAbsolute(path.join(ws, 'a2')), '시험 준비가 맞아야 「전환 안 함」이 뜻이 있다');
  fs.rmSync(path.join(home, 'sessions', '101.json'));
  sessionFile(home, { pid: 201, sessionId: sidOld, cwd: path.join(ws, 'a2'), status: 'idle', startedAt: T0 });
  // 지난주 한도 (resetsAt 이 지금보다 앞)
  writeJsonl(transcriptPath(home, path.join(ws, 'a2'), sidOld), [L.fableLimit(T0 - 7 * 86400e3, Math.floor((T0 - 6 * 86400e3) / 1000))]);
  s.setNow(T0 + 15e3);
  await s.mon.tick();
  assert.equal(s.mon.snap.slots.find((v) => v.id === 'a2').running, true, '새 기록 파일을 실제로 읽었다');
  assert.equal(s.state.mode, 'fable');
});

test('초기화권: 주간 한도로 멈춘 세션은 그 뒤에 다른 세션이 응답을 받으면 풀린 것으로 본다 — 초기화 시각 전이라도 (FINDINGS 10.66)', async (t) => {
  const s = setup(t);
  await s.mon.tick();
  const week = { ...L.generalLimit(T0 + 10e3), apiErrorParams: { rate_limit_info: { status: 'rejected', resetsAt: (T0 + 100 * 3600e3) / 1000, rateLimitType: 'seven_day' } } };
  s.setNow(T0 + 20e3);
  s.add('a1', [week]);
  await s.mon.tick();
  const lim = () => accountLimits({ usage: s.mon.snap.usage, mode: s.mon.snap.mode, slots: s.mon.snap.slots, now: s.now() });
  assert.deepEqual(lim().map((l) => [l.kind, l.slots]), [['sevenDay', 1]]);
  // 초기화권을 쓰고 a2 에서 일을 시켰다 → Opus 로 응답 (초기화 시각은 그대로)
  s.setNow(T0 + 20 * 60e3);
  s.add('a2', [L.assistant(T0 + 19 * 60e3, 'claude-opus-5-5')]);
  await s.mon.tick();
  assert.equal(s.mon.snap.mode.okAt, T0 + 19 * 60e3);
  assert.deepEqual(lim(), []);
  assert.equal(s.mon.snap.slots.find((v) => v.id === 'a1').status, 'glimit', '멈춘 세션은 이어서 시킬 때까지 「멈춤」 (재개를 보낼 수 있다)');
  assert.equal(s.state.mode, 'fable', '주간 한도는 모드를 바꾸지 않는다');
});
