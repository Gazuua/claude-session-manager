'use strict';
/* 기존 탭 교체 (SPEC 11 · WORKPLAN Phase 7 · 수용 기준 A7 · A8) — 가짜 세션 · 가짜 프로세스로 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { verifyLegacyTarget } = require('../src/win/kill.js');
const { sessionFile, uuid } = require('./helpers.js');
const { makeMonitor } = require('./kit.js');

const WS = 'C:\\w';
const T0 = Date.parse('2026-11-12T00:00:00Z');

/** 프로세스 표: claude ← cmd /k claude --continue ← WindowsTerminal (실제 기존 탭 모양 · FINDINGS 10.15)
 *  시작 시각도 실제 차례대로: WT → cmd · PowerShell → claude */
const CLAUDE_START = (pid) => `13438800000000${1000 + pid}`;
function procTable(over = {}) {
  const t = new Map([
    [11, { start: CLAUDE_START(11), name: 'claude', ppid: 501 }],
    [12, { start: CLAUDE_START(12), name: 'claude', ppid: 502 }],
    [13, { start: CLAUDE_START(13), name: 'claude', ppid: 503 }],
    [501, { start: '134388000000000501', name: 'cmd', ppid: 900, cmdline: 'cmd /k claude --continue' }],
    [502, { start: '134388000000000502', name: 'cmd', ppid: 900, cmdline: 'cmd /k claude --continue' }],
    [503, { start: '134388000000000503', name: 'powershell', ppid: 900, cmdline: 'powershell.exe' }],
    [900, { start: '134388000000000100', name: 'WindowsTerminal', ppid: 4 }],
  ]);
  for (const [k, v] of Object.entries(over)) t.set(Number(k), { ...t.get(Number(k)), ...v });
  return t;
}

function setup(t, { dryRun = false, table = procTable(), busy = [], zeroFails = false } = {}) {
  const w = makeMonitor(t, {
    slots: [
      { id: 'a', title: 'a', dir: 'a' },
      { id: 'b', title: 'b', dir: 'b' },
      { id: 'c', title: 'c', dir: 'c' },
      { id: 'd', title: 'd', dir: 'd' },
    ],
    config: { workspace: WS, dryRun, idleDebounceSec: 45 },
    now: T0,
    ppid: (pid) => (table.get(pid) || {}).ppid ?? null,
    procQuery: async (pids) => new Map(pids.filter((p) => table.has(p)).map((p) => [p, table.get(p)])),
    ...(zeroFails
      ? {
          endZero: async () => {
            throw Object.assign(new Error('x'), { code: 'start' });
          },
        }
      : {}),
  });
  const sid = { a: uuid(), b: uuid(), c: uuid() };
  for (const [i, id] of ['a', 'b', 'c'].entries())
    sessionFile(w.home, { pid: 11 + i, sessionId: sid[id], cwd: path.join(WS, id), status: busy.includes(id) ? 'busy' : 'idle', startedAt: T0 - 3600e3, procStart: CLAUDE_START(11 + i) });
  return { cfg: w.cfg, mon: w.mon, events: w.events, kills: w.calls.kills, zeros: w.calls.zeros, launches: w.calls.launches, sid, setNow: w.setNow, table, home: w.home };
}

const acts = (ev) =>
  ev
    .read({ limit: 100 })
    .map((e) => e.action)
    .reverse();

test('끌 대상: cmd /k claude 탭은 cmd 째로 · PowerShell 탭은 claude 만', async (t) => {
  const s = setup(t);
  await s.mon.tick();
  const q = s.mon.procQuery;
  const a = await verifyLegacyTarget({ cfg: s.cfg, slot: s.mon.slots[0], entry: s.mon.lastBySlot.get('a'), query: q });
  assert.deepEqual([a.ok, a.kind, a.killPid, a.killStart, a.claudePid], [true, 'cmd', 501, '134388000000000501', 11]);
  const c = await verifyLegacyTarget({ cfg: s.cfg, slot: s.mon.slots[2], entry: s.mon.lastBySlot.get('c'), query: q });
  assert.deepEqual([c.ok, c.kind, c.killPid], [true, 'shell', 13]);
});

test('끌 대상: cmd 명령줄이 다르거나 · 래퍼(node) 탭이거나 · WT 밖이면 거부 (A8)', async (t) => {
  for (const [over, why] of [
    [{ 501: { cmdline: 'cmd /k npm run dev' } }, 'cmd 명령줄 다름'],
    [{ 501: { name: 'node', cmdline: 'node tab.js' } }, '부모 node'],
    [{ 900: { name: 'Code' } }, 'WT 탭 아님'],
    [{ 11: { start: '134388000000000099' } }, '시작 시각 다름'],
    // pid 재사용: claude 의 부모(cmd)가 먼저 끝나고 그 pid 를 다른 탭의 cmd 가 받음 · WT 도 같다 (2026-12-02 리뷰)
    [{ 501: { start: '134388000000002000' } }, '부모 다름 · 늦게 뜸'],
    [{ 900: { start: '134388000000000600' } }, 'WT 탭 아님 · 늦게 뜸'],
  ]) {
    const s = setup(t, { table: procTable(over) });
    await s.mon.tick();
    const r = await verifyLegacyTarget({ cfg: s.cfg, slot: s.mon.slots[0], entry: s.mon.lastBySlot.get('a'), query: s.mon.procQuery });
    assert.deepEqual([r.ok, r.why], [false, why]);
  }
});

test('예약 → 작업 중이면 기다림 → 모두 45초 넘게 쉬면 실행 · 같은 sessionId 로 슬롯 순서대로', async (t) => {
  const s = setup(t, { busy: ['b'] });
  let snap = await s.mon.tick();
  assert.equal(snap.legacy, 3);
  assert.deepEqual(s.mon.scheduleCutover(), { ok: true });
  snap = await s.mon.tick();
  assert.equal(snap.cutover.pending, true);
  assert.deepEqual(s.kills, [], '작업 중인 세션이 있으면 기다린다');
  // 모두 쉼
  const fs = require('node:fs');
  const f = path.join(s.home, 'sessions', '12.json');
  const j = JSON.parse(fs.readFileSync(f, 'utf8'));
  j.status = 'idle';
  j.statusUpdatedAt = T0;
  fs.writeFileSync(f, JSON.stringify(j));
  s.setNow(T0 + 60e3);
  await s.mon.tick();
  assert.deepEqual(s.kills.sort(), [11, 12, 13], 'claude 셋은 taskkill (하위까지)');
  assert.deepEqual(s.zeros, [
    [501, '134388000000000501'],
    [502, '134388000000000502'],
  ], 'cmd 둘은 종료 코드 0 (탭이 닫힘) · PowerShell 탭은 그대로');
  assert.ok(!acts(s.events).includes('교체 · 탭 남음'));
  assert.deepEqual(s.launches, [['a', 'b', 'c', 'd']], '탭이 없게 된 슬롯 + 원래 없던 슬롯을 순서대로');
  for (const id of ['a', 'b', 'c']) {
    assert.equal(s.mon.state.slots[id].sessionId, s.sid[id]);
    assert.equal(s.mon.state.slots[id].launchReason, 'cutover');
  }
  assert.equal(s.mon.state.cutoverPending, null);
  assert.ok(acts(s.events).includes('교체 시작'));
});

test('교체 뒤 모두 래퍼 탭 · 같은 sessionId 로 뜨면 「교체 끝」 · 3분 넘으면 「교체 확인 필요」', async (t) => {
  const s = setup(t);
  await s.mon.tick();
  s.mon.scheduleCutover();
  s.setNow(T0 + 60e3);
  await s.mon.tick();
  assert.ok(s.mon.cutover.check);
  s.setNow(T0 + 5 * 60e3);
  await s.mon.tick(); // 래퍼로 뜬 것이 없음 (가짜) → 3분 넘음
  assert.ok(acts(s.events).includes('교체 확인 필요'));
});

test('하나라도 확인이 안 되면 아무것도 끄지 않고 「교체 보류」 · 예약도 푼다', async (t) => {
  const s = setup(t, { table: procTable({ 502: { cmdline: 'cmd /k something' } }) });
  await s.mon.tick();
  s.mon.scheduleCutover();
  s.setNow(T0 + 60e3);
  await s.mon.tick();
  assert.deepEqual(s.kills, []);
  assert.deepEqual(s.launches, []);
  assert.ok(acts(s.events).includes('교체 보류'));
  assert.equal(s.mon.state.cutoverPending, null);
});

test('dry-run: 계획만 남긴다 (끄지도 띄우지도 않음)', async (t) => {
  const s = setup(t, { dryRun: true });
  await s.mon.tick();
  s.mon.scheduleCutover();
  s.setNow(T0 + 60e3);
  await s.mon.tick();
  assert.deepEqual(s.kills, []);
  assert.deepEqual(s.launches, []);
  const ev = s.events.read({ limit: 100 }).find((e) => e.action === '교체 (dry-run)');
  assert.equal(ev.text, 'a cmd 501 · b cmd 502 · c claude 13');
});

test('예약 취소 · 기존 탭이 없으면 예약 안 됨', async (t) => {
  const s = setup(t);
  await s.mon.tick();
  s.mon.scheduleCutover();
  assert.deepEqual(s.mon.cancelCutover(), { ok: true, changed: true });
  s.setNow(T0 + 60e3);
  await s.mon.tick();
  assert.deepEqual(s.kills, []);
  s.mon.snap.legacy = 0;
  assert.equal(s.mon.scheduleCutover().error, 'no-legacy');
});

test('cmd 를 종료 코드 0 으로 못 끝내면 taskkill 로 끄고 「교체 · 탭 남음」', async (t) => {
  const s = setup(t, { zeroFails: true });
  await s.mon.tick();
  s.mon.scheduleCutover();
  s.setNow(T0 + 60e3);
  await s.mon.tick();
  assert.deepEqual(s.kills.sort((x, y) => x - y), [11, 12, 13, 501, 502]);
  const left = s.events.read({ limit: 100 }).filter((e) => e.action === '교체 · 탭 남음');
  assert.deepEqual(left.map((e) => [e.slot, e.text]).sort(), [
    ['a', 'start'],
    ['b', 'start'],
  ]);
  assert.deepEqual(s.launches, [['a', 'b', 'c', 'd']], '탭이 남아도 교체는 이어간다');
});

test('답 대기(waiting) · 처음 보는 status 는 작업 중 → 교체를 기다린다 · 「세션 상태 값」은 처음 보는 값만 한 번', async (t) => {
  const s = setup(t);
  const fs = require('node:fs');
  const f = path.join(s.home, 'sessions', '12.json');
  const j = JSON.parse(fs.readFileSync(f, 'utf8'));
  fs.writeFileSync(f, JSON.stringify({ ...j, status: 'waiting', waitingFor: 'dialog open' }));
  await s.mon.tick();
  assert.equal(s.mon.snap.slots.find((v) => v.id === 'b').status, 'ask');
  assert.deepEqual(s.mon.snap.slots.find((v) => v.id === 'b').ask, { reason: '선택 창' });
  assert.equal(s.mon.snap.counts.ask, 1);
  assert.equal(s.events.read({ limit: 100 }).filter((e) => e.action === '세션 상태 값').length, 0, 'waiting 은 아는 값');
  assert.deepEqual(
    s.events.read({ limit: 100 }).filter((e) => e.action === '답 대기').map((e) => [e.slot, e.text]),
    [['b', '선택 창']],
  );
  fs.writeFileSync(f, JSON.stringify({ ...j, status: 'pondering' }));
  await s.mon.tick();
  s.mon.scheduleCutover();
  s.setNow(T0 + 60e3);
  await s.mon.tick();
  await s.mon.tick();
  assert.deepEqual(s.kills, [], 'b 가 작업 중으로 보이므로 기다린다');
  assert.equal(s.events.read({ limit: 100 }).filter((e) => e.action === '세션 상태 값').length, 1);
  assert.equal(s.mon.snap.slots.find((v) => v.id === 'b').running, true, '버리지 않으므로 떠 있는 것으로 보인다');
  fs.writeFileSync(f, JSON.stringify({ ...j, status: 'idle', statusUpdatedAt: T0 }));
  s.setNow(T0 + 120e3);
  await s.mon.tick();
  assert.deepEqual(s.kills.sort(), [11, 12, 13]);
});

test('못 읽은 세션 파일이 있으면 교체를 기다린다 · 없어지면 진행', async (t) => {
  const s = setup(t);
  const fs = require('node:fs');
  const bad = path.join(s.home, 'sessions', '77.json');
  fs.writeFileSync(bad, '{ broken');
  await s.mon.tick();
  s.mon.scheduleCutover();
  s.setNow(T0 + 60e3);
  await s.mon.tick();
  assert.deepEqual(s.kills, []);
  assert.equal(s.mon.state.cutoverPending.requestedAt > 0, true, '예약은 그대로');
  fs.rmSync(bad);
  await s.mon.tick();
  assert.deepEqual(s.kills.sort(), [11, 12, 13]);
});

test('띄우기 직전에 그 폴더에 살아 있는 claude 가 있으면 그 슬롯은 띄우지 않는다', async (t) => {
  const s = setup(t);
  // 끄는 사이에 d 폴더에서 대화형 claude 가 떴다고 친다 (살아 있는 pid = 이 테스트 프로세스)
  const origKill = s.mon.restarter.kill;
  s.mon.restarter.kill = async (pid) => {
    sessionFile(s.home, { pid: process.pid, sessionId: uuid(), cwd: path.join(WS, 'd'), status: 'idle', procStart: '134388000000000999' });
    return origKill(pid);
  };
  await s.mon.tick();
  s.mon.scheduleCutover();
  s.setNow(T0 + 60e3);
  await s.mon.tick();
  assert.deepEqual(s.launches, [['a', 'b', 'c']]);
  const ev = s.events.read({ limit: 100 }).find((e) => e.action === '교체 · 띄우기 안 함');
  assert.deepEqual([ev.slot, ev.text], ['d', '세션 떠 있음']);
});
