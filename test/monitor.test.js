'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { liveKey } = require('../src/claude/registry.js');
const { sessionFile, writeJsonl, appendJsonl, transcriptPath, uuid, L } = require('./helpers.js');
const { makeMonitor } = require('./kit.js');

const NOW = Date.parse('2026-11-12T00:00:00Z'); // 2026-11-12 (목) 09:00 KST — 복귀(11-14 13:00) 전
const LIMIT_T = Date.parse('2026-11-11T02:14:25Z');

function setup(t) {
  const saved = [];
  const w = makeMonitor(t, {
    slots: [
      { id: 'main', title: 'main', dir: 'hyper_hq' },
      { id: 'wt1', title: 'wt1', dir: 'hyper_hq-wt1' },
      { id: 'inv', title: 'app_b', dir: 'app_b' },
      { id: 'off', title: 'statusline', dir: 'statusline' },
      { id: 'sm', title: 'session_manager', dir: 'claude_session_manager', protected: true },
    ],
    now: NOW,
    fresh: true,
    persist: (st) => saved.push(JSON.parse(JSON.stringify(st))),
  });
  const { cfg, home, mon, events } = w;
  const ws = cfg.workspace;
  const sids = { main: uuid(), wt1: uuid(), inv: uuid(), sm: uuid(), probe: uuid() };
  const cwd = (d) => path.join(ws, d);
  // main: 오래전 Fable 한도 → Opus 로 일하는 중 (busy)
  sessionFile(home, { pid: 11, sessionId: sids.main, cwd: cwd('hyper_hq'), status: 'busy', startedAt: NOW - 3600e3 });
  writeJsonl(transcriptPath(home, cwd('hyper_hq'), sids.main), [
    L.owner(),
    L.user(LIMIT_T - 60e3, cwd('hyper_hq'), sids.main),
    L.assistant(LIMIT_T - 30e3, 'claude-fable-5-2'),
    L.fableLimit(LIMIT_T + 2000),
    L.modelCmd(LIMIT_T + 300e3, 'Opus 5.5'),
    L.effortCmd(LIMIT_T + 310e3, 'max'),
    L.blob(300 * 1024),
    L.lastPrompt(),
    L.assistant(NOW - 60e3, 'claude-opus-5-5', { cc: 2000, cr: 180000 }),
  ]);
  // wt1: 한도 오류가 마지막 줄 = 멈춰 있음
  sessionFile(home, { pid: 12, sessionId: sids.wt1, cwd: cwd('hyper_hq-wt1'), status: 'idle', startedAt: NOW - 3600e3 });
  writeJsonl(transcriptPath(home, cwd('hyper_hq-wt1'), sids.wt1), [L.assistant(LIMIT_T - 90e3, 'claude-fable-5-2'), L.fableLimit(LIMIT_T)]);
  // app_b: 마지막 응답은 Fable, 그 뒤 /model opus (FINDINGS 10.9)
  sessionFile(home, { pid: 13, sessionId: sids.inv, cwd: cwd('app_b'), status: 'idle', startedAt: NOW - 3600e3 });
  writeJsonl(transcriptPath(home, cwd('app_b'), sids.inv), [L.assistant(LIMIT_T - 7200e3, 'claude-fable-5-2'), L.modelCmd(LIMIT_T + 360e3, 'Opus 5.5')]);
  // statusline 폴더에는 print 모드 세션만 (probe 같은 것) → 꺼짐이어야 함
  sessionFile(home, { pid: 14, sessionId: sids.probe, cwd: cwd('statusline'), status: 'busy', entrypoint: 'sdk-cli' });
  // session_manager: 기록 파일이 아직 없음 (새 세션)
  sessionFile(home, { pid: 15, sessionId: sids.sm, cwd: cwd('claude_session_manager'), status: 'busy', startedAt: NOW - 60e3 });
  return { cfg, home, mon, events, saved, sids, cwd, setNow: w.setNow };
}

test('처음 점검: 기록에서 Fable 한도를 찾아 모드 = Opus · 복귀 = resetsAt · 감지 = 가장 먼저 걸린 슬롯', async (t) => {
  const { mon, events } = setup(t);
  const snap = await mon.tick();
  assert.equal(snap.mode.mode, 'opus');
  assert.equal(snap.mode.reason, 'auto-limit');
  assert.equal(snap.mode.fableBlockedUntil, 1794628800000);
  assert.equal(snap.mode.blocked, true);
  assert.equal(snap.mode.lastLimit.slot, 'wt1');
  assert.equal(snap.mode.lastLimit.t, LIMIT_T);
  assert.ok(events.read().some((e) => e.action === '기록 확인'));
});

test('슬롯 상태: 작업 중 · Fable 한도(멈춤) · 대기 · 꺼짐 + 실제 모델 · effort · 문맥', async (t) => {
  const { mon } = setup(t);
  const snap = await mon.tick();
  const by = Object.fromEntries(snap.slots.map((v) => [v.id, v]));
  assert.equal(by.main.status, 'busy');
  assert.deepEqual([by.main.actual.model, by.main.actual.effort, by.main.actual.ctx], ['Opus 5.5', 'max', 182002]);
  assert.equal(by.wt1.status, 'limit');
  assert.equal(by.inv.status, 'idle');
  assert.equal(by.inv.actual.model, 'Opus 5.5', '마지막 응답 뒤의 /model 이 이긴다');
  assert.equal(by.off.status, 'off', 'print 모드 세션은 슬롯 세션이 아님');
  assert.equal(by.off.running, false);
  assert.equal(by.sm.status, 'busy');
  assert.equal(by.sm.actual, null, '기록 파일이 아직 없음');
  assert.equal(by.sm.protected, true);
  assert.ok(snap.slots.every((v) => !v.running || v.legacy), 'Phase 1: 모두 기존 탭');
  assert.equal(by.main.target.model, 'opus');
  assert.equal(by.main.target.effort, 'max');
  assert.deepEqual(snap.counts, { ask: 0, busy: 2, shell: 0, idle: 1, pending: 0, off: 1, limit: 1 });
});

test('화면 · API 로 나가는 상태에 비밀 · 대화 내용이 없다 (SPEC 15)', async (t) => {
  const { mon, sids } = setup(t);
  const all = JSON.stringify(await mon.tick());
  for (const bad of ['SECRET', 'messagingSocketPath', 'bridgeSessionId', 'pidDomain', 'accountUuid', ...Object.values(sids)]) assert.ok(!all.includes(bad), `${bad} 가 나가면 안 된다`);
});

test('새로 붙은 Fable 한도 오류 · /model 은 이벤트로 남는다 (처음 훑은 것은 남기지 않음)', async (t) => {
  const { mon, events, home, cwd, sids, setNow } = setup(t);
  await mon.tick();
  const n0 = events.read({ limit: 100 }).length;
  assert.equal(events.read({ limit: 100 }).filter((e) => e.action === 'Fable 한도').length, 0);
  setNow(NOW + 15e3);
  appendJsonl(transcriptPath(home, cwd('hyper_hq'), sids.main), [L.fableLimit(NOW + 10e3), L.modelCmd(NOW + 12e3, 'Sonnet 5.5')]);
  const snap = await mon.tick();
  const got = events.read({ limit: 100 }).slice(0, events.read({ limit: 100 }).length - n0);
  assert.deepEqual(
    got.map((e) => [e.action, e.slot]).reverse(),
    [
      ['Fable 한도', 'main'],
      ['탭에서 모델', 'main'],
    ],
  );
  assert.equal(got.find((e) => e.action === 'Fable 한도').level, 'warn');
  const main = snap.slots.find((v) => v.id === 'main');
  assert.equal(main.actual.model, 'Sonnet 5.5');
  assert.equal(snap.mode.lastLimit.slot, 'main');
});

test('읽은 위치를 state 에 남기고, 다음 데몬은 거기서 잇는다', async (t) => {
  const { mon, saved, sids } = setup(t);
  await mon.tick();
  const st = saved.at(-1);
  assert.ok(st.transcripts[sids.main].offset > 0);
  assert.ok(st.transcripts[sids.main].summary.lastAssistant);
  assert.equal(st.mode, 'opus');
  await mon.tick();
  assert.equal(saved.length, 1, '바뀐 게 없으면 다시 쓰지 않는다');
});

test('복귀 시각이 지난 뒤 처음 뜨면 모드는 Fable 그대로', async (t) => {
  const s = setup(t);
  s.setNow(Date.parse('2026-11-14T05:00:00Z')); // 11-14 14:00 KST
  const snap = await s.mon.tick();
  assert.equal(snap.mode.mode, 'fable');
  assert.equal(snap.mode.lastLimit.slot, 'wt1');
});

test('같은 폴더 세션이 둘이면 경고를 한 번만 남긴다', async (t) => {
  const { mon, home, cwd, events } = setup(t);
  sessionFile(home, { pid: 16, sessionId: uuid(), cwd: cwd('hyper_hq'), status: 'idle', startedAt: NOW - 10e3 });
  await mon.tick();
  await mon.tick();
  assert.equal(events.read({ level: 'warn' }).filter((e) => e.action === '세션 겹침').length, 1);
  fs.rmSync(path.join(home, 'sessions', '16.json'));
});

// 풀린 경고는 지운다 → 다시 생기면 다시 남긴다 (리뷰 2026-12-02 · 전에는 데몬을 다시 띄울 때까지 로그 · 알림이 없었다)
test('세션 겹침이 풀린 뒤 다시 생기면 경고를 다시 남긴다 · 잠깐(1분 안) 안 보인 것은 이어진 것으로', async (t) => {
  const { mon, home, cwd, events, setNow } = setup(t);
  const dup = () => sessionFile(home, { pid: 16, sessionId: uuid(), cwd: cwd('hyper_hq'), status: 'idle', startedAt: NOW - 10e3 });
  const undup = () => fs.rmSync(path.join(home, 'sessions', '16.json'));
  const warns = () => events.read({ level: 'warn' }).filter((e) => e.action === '세션 겹침').length;
  dup();
  await mon.tick();
  undup();
  setNow(NOW + 30e3);
  await mon.tick();
  dup();
  setNow(NOW + 40e3);
  await mon.tick();
  assert.equal(warns(), 1, '잠깐 안 보였다 다시 보인 것은 한 번');
  undup();
  setNow(NOW + 110e3);
  await mon.tick();
  dup();
  setNow(NOW + 120e3);
  await mon.tick();
  assert.equal(warns(), 2, '풀린 뒤 다시 겹침');
  undup();
});

test('상태 저장 실패가 풀린 뒤 다시 실패하면 경고를 다시 남긴다', (t) => {
  let fail = true;
  const { mon, events } = makeMonitor(t, {
    persist: () => {
      if (fail) throw Object.assign(new Error('disk'), { code: 'ENOSPC' });
    },
  });
  const warns = () => events.read({ level: 'warn' }).filter((e) => e.action === '상태 저장 실패').length;
  mon.save();
  mon.save();
  assert.equal(warns(), 1);
  fail = false;
  mon.save();
  fail = true;
  mon.save();
  assert.equal(warns(), 2);
});

test('기록 읽기 실패가 풀린 뒤 다시 실패하면 경고를 다시 남긴다', async (t) => {
  const { mon, events, sids, setNow } = setup(t);
  await mon.tick();
  const tr = mon.records.trackers.get(sids.main);
  const fail = () => (tr.update = () => {
    throw Object.assign(new Error('busy'), { code: 'EBUSY' });
  });
  const warns = () => events.read({ level: 'warn' }).filter((e) => e.action === '기록 읽기 실패' && e.slot === 'main').length;
  fail();
  await mon.tick();
  await mon.tick();
  assert.equal(warns(), 1);
  delete tr.update; // 다시 읽힌다
  setNow(NOW + 70e3);
  await mon.tick();
  fail();
  setNow(NOW + 80e3);
  await mon.tick();
  assert.equal(warns(), 2);
});

test('점검의 한 단계가 던져도(기다리는 단계가 거절돼도) 경고 한 번 · 점검은 끝까지 간다', async (t) => {
  const { mon, events } = makeMonitor(t);
  let nudged = 0;
  mon.usage.tick = () => {
    throw Object.assign(new Error('boom'), { code: 'EX' });
  };
  mon.cutover.tick = async () => {
    throw new Error('cut boom');
  };
  mon.nudger.tick = async () => nudged++;
  const snap = await mon.tick();
  assert.equal(snap.slots.length, 2, '화면용 묶음은 만든다');
  await mon.tick();
  assert.equal(nudged, 2, '뒤의 단계도 돈다');
  const warns = events.read({ level: 'warn' });
  assert.deepEqual(warns.filter((e) => e.action === '사용량 오류').map((e) => [e.kind, e.text]), [['system', 'EX']], '같은 오류는 한 번');
  assert.deepEqual(warns.filter((e) => e.action === '교체 오류').map((e) => [e.kind, e.text]), [['restart', 'cut boom']]);
});

test('수동 압축 흔적 → 「압축 · 슬롯 / 48k → 9k」 · 자동 압축은 남기지 않는다', async (t) => {
  const { mon, events, home, cwd, sids, setNow } = setup(t);
  await mon.tick();
  setNow(NOW + 15e3);
  appendJsonl(transcriptPath(home, cwd('hyper_hq'), sids.main), [L.compact(NOW + 10e3, 'auto', 967000, 20000), L.compact(NOW + 11e3, 'manual', 48031, 8948)]);
  await mon.tick();
  const got = events.read({ limit: 100 }).filter((e) => e.action === '압축');
  assert.deepEqual(got.map((e) => [e.slot, e.text]), [['main', '48k → 9k']]);
});

test('탭에서 직접 바꿈: 이번에 띄운 뒤 /model 을 치면 「수동」 · 되돌리지 않는다 (적용 대기 아님)', async (t) => {
  const { mon, home, cwd, sids, setNow } = setup(t);
  const st = (mon.state.slots.main = { wrapperPid: 900, wrapperStart: '1', claudePid: 11, claudeStartedAt: NOW - 600e3, launchedSpec: { modelKey: 'opus', model: 'opus', effort: 'max', autocompact: { enabled: true, window: 'auto' } } });
  mon.liveness.check = async (entries) => new Map(entries.map((e) => [liveKey(e), { alive: true, verified: true, ppid: e.pid === 11 ? 900 : 1 }]));
  mon.state.mode = 'opus';
  mon.fresh = false;
  let snap = await mon.tick();
  let main = snap.slots.find((v) => v.id === 'main');
  assert.deepEqual([main.wrapper, main.manual, main.pending], [true, false, false]);
  setNow(NOW + 15e3);
  appendJsonl(transcriptPath(home, cwd('hyper_hq'), sids.main), [L.modelCmd(NOW + 10e3, 'Sonnet 5.5')]);
  snap = await mon.tick();
  main = snap.slots.find((v) => v.id === 'main');
  assert.deepEqual([main.manual, main.pending, main.actual.model], [true, false, 'Sonnet 5.5']);
  assert.equal(st.restartIntent, undefined, '되돌리려고 재시작하지 않는다');
});

test('화면이 고를 수 있는 자동 압축 기준은 설정 값 그대로 (snap.caps.windows · 리뷰 2026-12-02 arch#6)', async (t) => {
  const { mon } = makeMonitor(t, { config: { autocompactWindows: ['auto', '300k', '1m'] } });
  await mon.tick();
  assert.deepEqual(mon.snap.caps.windows, ['auto', '300k', '1m']);
});
