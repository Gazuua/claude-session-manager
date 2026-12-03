'use strict';
/* 전환 전 압축 (SPEC 8.2 · 사용자 요청 2026-11-14 · 11-23 어떤 모델로 바뀌든): 모델이 바뀔 때 문맥이 크면
 *   ① 바뀌기 전 모델 그대로 /compact → ② 기록에 압축 흔적 → ③ Fable 로 (복귀 때는 이어서 진행 메시지를 보내지 않는다 · SPEC 9)
 * 래퍼는 시험이 흉내 낸다 — 끈 뒤 데몬에 묻고(plan) 새 claude 가 떴다고 알린다(report). 끄기는 가짜 (test/kit.js) */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { sessionFile, writeJsonl, appendJsonl, transcriptPath, uuid, L } = require('./helpers.js');
const { makeMonitor } = require('./kit.js');

const T0 = Date.parse('2026-11-14T04:02:00Z'); // 토요일 13:02 KST — 초기화 직후
const WSTART = '134389000000000200'; // 래퍼 200 의 시작 시각
const pstart = (pid) => `1343890000000${String(pid).padStart(5, '0')}`;
const OPUS = { modelKey: 'opus', model: 'opus', effort: 'max', autocompact: { enabled: true, window: 'auto' } };
const FABLE = { modelKey: 'fable', model: 'fable', effort: null, autocompact: { enabled: true, window: 'auto' } };

/** 슬롯 a: 래퍼 탭 · Opus 로 떠 있음 · 문맥 ctx · 모드 opus (복귀 전) */
function world(t, { ctx = 400_000, config = {}, mode = 'opus', launched = OPUS, model = 'claude-opus-5-5', probe = null } = {}) {
  const procs = new Map([[200, { start: WSTART, name: 'node', ppid: 1 }]]);
  const w = makeMonitor(t, {
    slots: [{ id: 'a', title: 'a', dir: 'a' }],
    config: { dryRun: false, compactEnabled: true, restartGapSec: 0, ...config },
    now: T0,
    ...(probe ? { probe } : {}),
    state: { mode },
    ppid: (pid) => (procs.get(pid) || {}).ppid ?? 1,
    procQuery: async (pids) => new Map(pids.filter((p) => procs.has(p)).map((p) => [p, procs.get(p)])),
  });
  const sid = uuid();
  const cwd = path.join(w.ws, 'a');
  const file = transcriptPath(w.home, cwd, sid);
  writeJsonl(file, [L.assistant(T0 - 3600e3, model, { cc: 0, cr: ctx - 2 })]); // 문맥 = input 2 + cache_read
  w.state.slots.a = { wrapperPid: 200, wrapperStart: WSTART, sessionId: sid, launchedSpec: launched };
  let pid = 0;
  /** 래퍼가 claude 를 띄운 것처럼: 세션 목록 · 프로세스 · 데몬에 알림 (쉰 지 1시간으로) */
  const up = (newPid, launchId = null) => {
    if (pid) {
      fs.rmSync(path.join(w.home, 'sessions', `${pid}.json`), { force: true });
      procs.delete(pid);
    }
    pid = newPid;
    procs.set(pid, { start: pstart(pid), name: 'claude', ppid: 200 });
    sessionFile(w.home, { pid, sessionId: sid, cwd, status: 'idle', startedAt: w.getNow() - 3600e3, procStart: pstart(pid) });
    w.mon.report({ slot: 'a', event: 'claude-start', wrapperPid: 200, claudePid: pid, launchId });
  };
  /** 데몬이 claude 를 끈 뒤 래퍼가 하는 일: 끝났다고 알리고 · 무엇을 띄울지 묻고 · 띄운다 */
  const relaunch = async (newPid) => {
    w.mon.report({ slot: 'a', event: 'claude-exit', wrapperPid: 200, code: 1, ms: 60_000 });
    const p = await w.mon.plan({ slot: 'a', phase: 'exit', wrapperPid: 200 });
    assert.equal(p.action, 'run', '재시작 의도가 있어야 다시 띄운다');
    up(newPid, p.launchId);
    return p;
  };
  const evs = () =>
    w.events
      .read({ limit: 50 })
      .reverse()
      .map((e) => [e.action, e.text || '']);
  return { ...w, sid, file, up, relaunch, evs, view: () => w.mon.viewById('a'), st: () => w.state.slots.a, advance: (ms) => w.setNow(w.getNow() + ms) };
}

test('Fable 복귀: 큰 문맥은 바뀌기 전 모델(Opus)로 먼저 압축 → 압축 흔적 → Fable 로 (이어서 진행 메시지 없이)', async (t) => {
  const x = world(t);
  x.up(100);
  await x.mon.tick();
  assert.deepEqual([x.view().wrapper, x.view().pending, x.view().actual.ctx], [true, false, 400_000], '시험 준비');
  assert.deepEqual(x.mon.snap.caps.preCompact, { minTokens: 200_000 });

  x.mon.mode.returnToFable('auto-reset'); // 자동 복귀 (초기화 뒤 — 손으로 고른 것은 재시작 횟수에 넣지 않는다)
  await x.mon.tick();
  // ① Opus 그대로 /compact — 아직 Fable 로 띄우지 않는다
  assert.deepEqual(x.calls.kills, [100]);
  assert.deepEqual([x.st().restartIntent.firstInput, x.st().restartIntent.keepSpec, x.st().preCompact.phase], ['compact', true, 'running']);
  const p1 = await x.relaunch(101);
  assert.equal(p1.spec.modelKey, 'opus', '바뀌기 전 모델로');
  // 아무도 이름을 안 붙인 대화(세션 목록의 nameSource: derived)라 슬롯 이름을 붙인다 (--name · 탭 제목)
  assert.deepEqual(p1.args.slice(-11), ['--resume', x.sid, '--name', 'a', '--model', 'opus', '--effort', 'max', '--settings', '{"enableWorkflows":true}', '/compact']);
  assert.equal(x.st().launchedSpec.modelKey, 'opus');

  // 압축이 도는 동안: 적용 대기로 남고 전환은 시작하지 않는다
  x.advance(60e3);
  await x.mon.tick();
  x.advance(60e3);
  await x.mon.tick();
  assert.deepEqual(x.calls.kills, [100]);
  assert.deepEqual([x.view().pending, x.view().compacting, x.mon.restarter.pendingOf('a')], [true, true, null]);

  // ② 압축 흔적 → ③ Fable 로 (압축한 지 얼마 안 됐어도 같은 슬롯 10분 제한에 걸리지 않는다)
  appendJsonl(x.file, [L.compact(x.getNow(), 'manual', 400_000, 12_000)]);
  x.advance(15e3);
  await x.mon.tick();
  assert.deepEqual(x.calls.kills, [100, 101]);
  assert.deepEqual([x.st().restartIntent.firstInput, x.st().restartIntent.reason, x.st().restartIntent.keepSpec], [null, '모델 전환(Opus → Fable)', undefined]);
  const p2 = await x.relaunch(102);
  assert.equal(p2.spec.modelKey, 'fable');
  assert.ok(p2.args.includes('fable') && !p2.args.includes('opus'));
  assert.deepEqual([p2.args.slice(-8), p2.firstInput], [['--resume', x.sid, '--name', 'a', '--model', 'fable', '--settings', '{"enableWorkflows":true}'], null], '쉬던 세션 — 메시지 없이 띄우기만 (토큰을 쓰지 않는다)');
  await x.mon.tick();
  assert.deepEqual([x.view().pending, x.view().compacting, x.st().preCompact], [false, false, undefined]);
  assert.equal(x.st().restartHistory.length, 1, '두 번 띄웠지만 재시작 횟수는 한 번');
  assert.deepEqual(x.evs(), [
    ['띄움', ''],
    ['전환 · Opus → Fable', ''],
    ['전환 전 압축', '문맥 400k'],
    ['재시작', 'Opus · max · 압축'],
    ['압축', '400k → 12k'],
    ['재시작', 'Fable'],
  ]);
});

test('압축 흔적이 기한 안에 없으면 경고하고 그대로 전환한다 (전환이 멈추지 않는다)', async (t) => {
  const x = world(t, { config: { preSwitchCompact: { timeoutSec: 120 } } });
  x.up(100);
  await x.mon.tick();
  await x.mon.mode.manual('fable', { force: true });
  await x.mon.tick();
  await x.relaunch(101);
  x.advance(100e3);
  await x.mon.tick();
  assert.deepEqual(x.calls.kills, [100], '기한 전에는 기다린다');
  x.advance(30e3);
  await x.mon.tick();
  assert.deepEqual(x.calls.kills, [100, 101]);
  assert.equal(x.st().restartIntent.firstInput, null);
  const p = await x.relaunch(102);
  assert.equal(p.spec.modelKey, 'fable');
  await x.mon.tick();
  assert.deepEqual([x.view().pending, x.st().preCompact, x.st().compactWatch], [false, undefined, null]);
  assert.deepEqual(x.evs().slice(-2), [
    ['전환 전 압축 실패', '압축 흔적 없음 · 2분 · 그대로 전환'],
    ['재시작', 'Fable'],
  ]);
  assert.ok(!x.evs().some((e) => e[0] === '압축 흔적 없음'), '경고는 한 번만 (지금 압축의 5분 경고와 겹치지 않게)');
});

test('먼저 압축하지 않는 경우: 작은 문맥 · 꺼 둠 · 지금 압축이 꺼져 있음', async (t) => {
  // 끝의 값 = 이어서 진행 메시지: 복귀(모드 전환)는 보내지 않고 · 슬롯 설정을 바꾼 재시작은 전처럼 보낸다
  for (const [name, opts, prep, first] of [
    ['작은 문맥', { ctx: 60_000 }, null, null],
    ['꺼 둠', { config: { preSwitchCompact: { enabled: false } } }, null, null],
    ['지금 압축 꺼짐', { config: { compactEnabled: false } }, null, null],
    ['슬롯 설정 · 작은 문맥', { ctx: 60_000 }, (x) => x.mon.updateSlotSettings('a', { model: 'fable' }), 'resume'],
  ]) {
    const x = world(t, opts);
    x.up(100);
    await x.mon.tick();
    if (prep) prep(x);
    else await x.mon.mode.manual('fable', { force: true });
    await x.mon.tick();
    assert.deepEqual(x.calls.kills, [100], name);
    assert.deepEqual([x.st().restartIntent.firstInput, x.st().restartIntent.keepSpec, x.st().preCompact], [first, undefined, undefined], name);
    const p = await x.relaunch(101);
    assert.equal(p.spec.modelKey, 'fable', name);
    assert.ok(!x.evs().some((e) => e[0] === '전환 전 압축'), name);
  }
});

test('Fable → Opus: 한도로 막힌 Fable 로는 먼저 압축하지 않는다 (바로 Opus 로) · 막히지 않았으면 Fable 로 먼저 압축', async (t) => {
  // 한도를 본 뒤 (자동 전환과 같다 — 계정 단위라 멈추지 않은 세션도 Fable 로는 압축할 수 없다)
  const x = world(t, { mode: 'fable', launched: FABLE, model: 'claude-fable-5-2' });
  x.up(100);
  await x.mon.tick();
  x.state.fableBlockedUntil = T0 + 7 * 86400e3;
  x.state.lastLimitEvent = { slot: 'b', t: T0 - 60e3 };
  await x.mon.tick();
  assert.deepEqual([x.mon.snap.mode.blocked, x.mon.snap.mode.limited], [true, true]);
  await x.mon.mode.manual('opus');
  await x.mon.tick();
  assert.deepEqual(x.calls.kills, [100]);
  assert.deepEqual([x.st().restartIntent.firstInput, x.st().preCompact], ['resume', undefined]);
  assert.equal((await x.relaunch(101)).spec.modelKey, 'opus');

  // 손으로 Opus 로 (한도를 본 적 없음 · 복귀 시각만 잡힌다) → Fable 이 아직 되므로 Fable 로 먼저 압축
  const y = world(t, { mode: 'fable', launched: FABLE, model: 'claude-fable-5-2' });
  y.up(100);
  await y.mon.tick();
  await y.mon.mode.manual('opus');
  await y.mon.tick();
  assert.deepEqual([y.mon.snap.mode.blocked, y.mon.snap.mode.limited], [true, false]);
  assert.deepEqual([y.calls.kills, y.st().restartIntent.firstInput, y.st().restartIntent.keepSpec, y.st().preCompact.phase], [[100], 'compact', true, 'running']);
  assert.equal((await y.relaunch(101)).spec.modelKey, 'fable', '바뀌기 전 모델로');
  appendJsonl(y.file, [L.compact(y.getNow(), 'manual', 400_000, 12_000)]);
  y.advance(15e3);
  await y.mon.tick();
  assert.deepEqual(y.calls.kills, [100, 101]);
  assert.equal((await y.relaunch(102)).spec.modelKey, 'opus');
  await y.mon.tick();
  assert.equal(y.st().preCompact, undefined);
});

test('모델을 직접 고른 슬롯도 먼저 압축한다 (Opus → Fable · Opus → Sonnet) · effort 만 바꾸면 하지 않는다', async (t) => {
  for (const model of ['fable', 'sonnet']) {
    const x = world(t);
    x.up(100);
    await x.mon.tick();
    x.mon.updateSlotSettings('a', { model });
    await x.mon.tick();
    assert.deepEqual([x.calls.kills, x.st().restartIntent.firstInput, x.st().restartIntent.keepSpec, x.st().preCompact.phase], [[100], 'compact', true, 'running'], model);
    assert.equal((await x.relaunch(101)).spec.modelKey, 'opus', `${model}: 바뀌기 전 모델로`);
    appendJsonl(x.file, [L.compact(x.getNow(), 'manual', 400_000, 12_000)]);
    x.advance(15e3);
    await x.mon.tick();
    assert.deepEqual(x.calls.kills, [100, 101], model);
    assert.equal(x.st().restartIntent.reason, `설정 변경(모델 ${model === 'fable' ? 'Fable' : 'Sonnet'})`, model);
    assert.equal((await x.relaunch(102)).spec.modelKey, model);
    await x.mon.tick();
    assert.deepEqual([x.view().pending, x.st().preCompact], [false, undefined], model);
  }
  const e = world(t);
  e.up(100);
  await e.mon.tick();
  e.mon.updateSlotSettings('a', { effort: 'high' });
  await e.mon.tick();
  assert.deepEqual([e.calls.kills, e.st().restartIntent.keepSpec, e.st().preCompact], [[100], undefined, undefined], '같은 모델 — 캐시가 그대로라 줄일 까닭이 없다');
});

test('압축하다 한도에 걸리면 기한을 기다리지 않고 그대로 전환 · 떠 있는 모델로 되돌리면 압축 표시를 거둔다', async (t) => {
  const x = world(t);
  x.up(100);
  await x.mon.tick();
  x.mon.updateSlotSettings('a', { model: 'fable' });
  await x.mon.tick();
  await x.relaunch(101);
  appendJsonl(x.file, [L.generalLimit(x.getNow())]);
  x.advance(5e3);
  await x.mon.tick();
  assert.deepEqual(x.calls.kills, [100, 101], '멈춘 세션은 쉬기를 기다리지 않는다');
  assert.deepEqual(x.evs().find((e) => e[0] === '전환 전 압축 실패'), ['전환 전 압축 실패', '한도로 멈춤 · 그대로 전환']);
  assert.equal((await x.relaunch(102)).spec.modelKey, 'fable');

  const y = world(t);
  y.up(100);
  await y.mon.tick();
  y.mon.updateSlotSettings('a', { model: 'fable' });
  await y.mon.tick();
  await y.relaunch(101);
  assert.equal(y.st().preCompact.phase, 'running');
  y.mon.updateSlotSettings('a', { model: 'opus' }); // 떠 있는 모델(압축하며 띄운 Opus)로 되돌림
  await y.mon.tick();
  assert.deepEqual([y.view().pending, y.st().preCompact, y.calls.kills], [false, undefined, [100]]);
});

test('전체 모델 = 계기판의 모델 고르기 (SPEC 7.2 · 2026-11-30): 슬롯은 「자동」 그대로 · 모드가 바뀐다 · Fable 은 먼저 확인 · 큰 문맥은 먼저 압축', async (t) => {
  let fable = 'blocked';
  const x = world(t, { probe: async () => ({ result: fable, detail: 'test', ms: 0, at: T0 }) });
  x.up(100);
  await x.mon.tick();
  assert.deepEqual(await x.mon.updateAllSettings({ model: 'max' }), { ok: false, status: 400, error: 'model' });
  // Fable 이 아직 막혀 있으면 아무것도 바꾸지 않는다 (계기판의 Fable 복귀와 같다 — 「그래도 복귀」는 거기서)
  assert.deepEqual(await x.mon.updateAllSettings({ model: 'fable' }), { ok: false, status: 409, error: 'fable', probe: 'blocked' });
  assert.deepEqual([x.state.mode, x.mon.slots.map((s) => s.model), x.view().pending], ['opus', ['auto'], false]);
  fable = 'available';
  assert.deepEqual(await x.mon.updateAllSettings({ model: 'fable' }), { ok: true, changed: [], mode: 'fable' });
  assert.deepEqual([x.state.mode, x.mon.slots.map((s) => s.model)], ['fable', ['auto']], '세션마다 고정하지 않는다 — 한도 때 자동 전환이 그대로 된다');
  assert.equal(x.evs().filter((e) => e[0] === '전환 · Opus → Fable').length, 1);
  assert.deepEqual(await x.mon.updateAllSettings({ model: 'fable' }), { ok: true, changed: [], mode: 'fable' }, '바뀌는 것 없음');
  assert.equal(x.evs().filter((e) => e[0] === '전환 · Opus → Fable').length, 1, '이미 그 모델이면 다시 전환하지 않는다');
  assert.ok(!x.evs().some((e) => e[0] === '전체 설정' || e[0] === '설정'), '슬롯 설정이 바뀐 것이 없으면 설정 로그도 없다');
  await x.mon.tick();
  assert.deepEqual([x.calls.kills, x.st().restartIntent.firstInput, x.st().preCompact.phase], [[100], 'compact', 'running']);

  // 따로 정해 둔 세션도 함께 간다: 「자동」으로 돌아오고 · 고른 대로 지금
  const y = world(t);
  y.up(100);
  await y.mon.tick();
  y.mon.updateSlotSettings('a', { model: 'opus' }); // Opus 로 고정 (떠 있는 것과 같아 다시 뜨지 않는다)
  await y.mon.tick();
  assert.equal(y.view().pending, false);
  assert.deepEqual(await y.mon.updateAllSettings({ model: 'sonnet', apply: 'now' }), { ok: true, changed: ['a'], mode: 'sonnet' });
  assert.deepEqual([y.state.mode, y.mon.slots[0].model, y.st().applyWhen, y.st().pendingReason], ['sonnet', 'auto', 'now', '모델 전환(Opus → Sonnet)']);
  assert.ok(y.evs().some((e) => e[0] === '전체 설정' && e[1] === '모델 Sonnet · 세션 1개 · 지금'));
  await y.mon.tick();
  assert.deepEqual([y.calls.kills, y.st().preCompact.phase], [[100], 'running'], '모델이 바뀌니 먼저 압축 · 지금');
});

test('작업 중이면 쉴 때까지 압축도 기다린다 · dry-run 은 할 일만 남긴다', async (t) => {
  const x = world(t);
  x.up(100);
  const f = path.join(x.home, 'sessions', '100.json');
  const set = (o) => fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), ...o }));
  set({ status: 'busy', statusUpdatedAt: x.getNow() });
  await x.mon.tick();
  await x.mon.mode.manual('fable', { force: true });
  await x.mon.tick();
  assert.deepEqual([x.calls.kills, x.view().pending, x.mon.restarter.pendingOf('a').pre], [[], true, true], '작업 중 — 끊지 않는다');
  set({ status: 'idle', statusUpdatedAt: x.getNow() });
  x.advance(30e3);
  await x.mon.tick();
  assert.deepEqual(x.calls.kills, [], '쉰 지 45초가 안 됨');
  x.advance(30e3);
  await x.mon.tick();
  assert.deepEqual(x.calls.kills, [100]);

  const dry = world(t, { config: { dryRun: true } });
  dry.up(100);
  await dry.mon.tick();
  await dry.mon.mode.manual('fable', { force: true });
  await dry.mon.tick();
  assert.deepEqual([dry.calls.kills, dry.st().restartIntent, dry.st().preCompact], [[], undefined, undefined]);
  assert.deepEqual(dry.evs().at(-1), ['전환 전 압축 (dry-run)', '문맥 400k']);
});

test('이어서 진행 메시지: Fable 로 돌아올 때 쉬던 세션에는 안 보낸다 · 한도로 멈춰 있던 세션에는 보낸다 (SPEC 9)', async (t) => {
  // 한도로 멈춘 세션 (기록의 마지막 줄이 한도 오류) — 복귀 때도 끊긴 일을 잇게 보낸다 · 막힌 모델로는 먼저 압축하지 않는다 (한도가 아직 걸려 있다 · 1시간 뒤 초기화)
  const x = world(t);
  appendJsonl(x.file, [{ ...L.generalLimit(T0 - 600e3), apiErrorParams: { rate_limit_info: { status: 'rejected', resetsAt: (T0 + 3600e3) / 1000, rateLimitType: 'five_hour' } } }]);
  x.up(100);
  await x.mon.tick();
  assert.equal(x.view().status, 'glimit', '시험 준비: 한도로 멈춤');
  await x.mon.mode.manual('fable', { force: true });
  assert.equal(x.st().pendingResume, true);
  await x.mon.tick();
  assert.deepEqual(x.calls.kills, [100]);
  assert.deepEqual([x.st().restartIntent.firstInput, x.st().restartIntent.keepSpec, x.st().preCompact], ['resume', undefined, undefined]);
  const p = await x.relaunch(101);
  assert.match(p.args.at(-1), /모델 전환\(Opus → Fable\) 때문에/);
  assert.equal(x.st().pendingResume, undefined, '다시 띄우면 표시를 지운다');

  // 쉬던 세션: 표시가 false → 메시지 없이
  const y = world(t, { ctx: 60_000 });
  y.up(100);
  await y.mon.tick();
  await y.mon.mode.manual('fable', { force: true });
  assert.equal(y.st().pendingResume, false);
});

test('풀린 한도의 「멈춤」(새 응답 전까지 남는다 · SPEC 7.7)은 전환 전 압축을 막지 않는다 — 지금 모델로 먼저 압축 → 전환 · 끊긴 일은 잇는다 (코드 리뷰 2026-12-02)', async (t) => {
  const x = world(t);
  appendJsonl(x.file, [L.generalLimit(T0 - 600e3)]); // 세션 한도 — 초기화 시각이 이미 지났다
  x.up(100);
  await x.mon.tick();
  assert.deepEqual([x.view().status, x.view().stopped.kind], ['glimit', 'fiveHour'], '시험 준비: 「멈춤」은 남아 있다');
  await x.mon.mode.manual('fable', { force: true });
  assert.equal(x.st().pendingResume, true);
  await x.mon.tick();
  assert.deepEqual(x.calls.kills, [100]);
  assert.deepEqual([x.st().restartIntent.firstInput, x.st().restartIntent.keepSpec, x.st().preCompact.phase, x.st().preCompact.resume], ['compact', true, 'running', true]);
  assert.equal((await x.relaunch(101)).spec.modelKey, 'opus', '바뀌기 전 모델로');
  x.advance(60e3);
  await x.mon.tick();
  assert.deepEqual([x.calls.kills, x.st().preCompact.phase], [[100], 'running'], '남은 「멈춤」을 압축하다 걸린 한도로 보지 않는다');
  appendJsonl(x.file, [L.compact(x.getNow(), 'manual', 400_000, 12_000)]);
  x.advance(15e3);
  await x.mon.tick();
  assert.deepEqual(x.calls.kills, [100, 101]);
  const p = await x.relaunch(102);
  assert.equal(p.spec.modelKey, 'fable');
  assert.match(p.args.at(-1), /모델 전환\(Opus → Fable\) 때문에/, '압축 전에 적어 둔 이어서 진행');
});

test('Fable 이 막힌 줄 모르고 Fable 로 압축하다 실패하면 (손으로 Opus 전환 · 한도를 못 봄 · 2026-11-26) 기한을 기다리지 않고 그대로 전환 · 그것을 Fable 한도로 친다', async (t) => {
  const y = world(t, { mode: 'fable', launched: FABLE, model: 'claude-fable-5-2' });
  y.up(100);
  await y.mon.tick();
  await y.mon.mode.manual('opus');
  await y.mon.tick();
  assert.deepEqual([y.mon.snap.mode.limited, y.st().preCompact.phase], [false, 'running'], '한도를 본 적이 없으니 Fable 로 먼저 압축해 본다');
  assert.equal((await y.relaunch(101)).spec.modelKey, 'fable');
  appendJsonl(y.file, [L.compactFail(y.getNow() + 2000)]);
  y.advance(15e3);
  await y.mon.tick();
  assert.deepEqual(y.calls.kills, [100, 101], '10분 기한을 기다리지 않는다');
  assert.ok(y.evs().some((e) => e[0] === '전환 전 압축 실패' && e[1] === 'Fable 한도 · 그대로 전환'));
  assert.ok(y.evs().some((e) => e[0] === 'Fable 한도' && / · compact$/.test(e[1])));
  assert.deepEqual([y.state.lastLimitEvent.rule, y.mon.snap.mode.limited], ['compact', true], 'Fable 이 막힌 것을 알게 됐다');
  // 다른 세션은 이제 Fable 로 먼저 압축하지 않는다 (계정 단위)
  assert.equal(y.mon.restarter.wantsPreCompact({ launched: { model: 'fable' }, target: { model: 'opus' }, running: true, wrapper: true, stopped: null, actual: { ctx: 900_000 } }), false);
  const p = await y.relaunch(102);
  assert.deepEqual([p.spec.modelKey, p.reason], ['opus', '모델 전환(Fable → Opus)']);
  await y.mon.tick();
  assert.equal(y.st().preCompact, undefined);

  // 지금 압축이 실패해도 5분을 기다리지 않는다 · 이유가 Fable 한도가 아니면 한도로 치지 않는다
  const z = world(t);
  z.up(100);
  await z.mon.tick();
  z.mon.requestRestart('a', { compact: true, now: true });
  await z.mon.tick();
  await z.relaunch(101);
  assert.ok(z.st().compactWatch);
  appendJsonl(z.file, [L.compactFail(z.getNow() + 1000, 'Not enough messages to compact.')]);
  z.advance(15e3);
  await z.mon.tick();
  assert.equal(z.st().compactWatch, null);
  assert.deepEqual(z.evs().find((e) => e[0] === '압축 실패'), ['압축 실패', '압축 오류']);
  assert.ok(!z.evs().some((e) => e[0] === 'Fable 한도'));
});

test('2.1.332 의 Fable 한도 줄로도 자동 전환한다 (11-26 에 일반 한도로 잘못 봤던 줄)', async (t) => {
  const x = world(t, { mode: 'fable', launched: FABLE, model: 'claude-fable-5-2', ctx: 50_000 });
  x.state.autoSwitch = true;
  x.up(100);
  await x.mon.tick();
  appendJsonl(x.file, [L.fableLimitHit(x.getNow() + 1000)]);
  x.advance(15e3);
  await x.mon.tick();
  assert.deepEqual([x.state.mode, x.state.modeReason, x.state.lastLimitEvent.rule, x.state.fableBlockedUntil], ['opus', 'auto-limit', 'text', 1795842000000]);
  assert.ok(x.evs().some((e) => e[0] === 'Fable 한도'));
  assert.ok(!x.evs().some((e) => e[0] === '한도'), '일반 한도로 남기지 않는다');
});

test('전체 설정: effort 만 · 모델 + effort · 자동 압축 — 준 칸만 바꾸고 바뀐 슬롯만 · 로그 한 줄 · 지금이면 쉬기를 기다리지 않는다', async (t) => {
  const x = world(t);
  x.up(100);
  await x.mon.tick();
  assert.deepEqual(await x.mon.updateAllSettings({}), { ok: false, status: 400, error: 'empty' });
  assert.deepEqual(await x.mon.updateAllSettings({ effort: 'ultra' }), { ok: false, status: 400, error: 'effort' });
  assert.deepEqual(await x.mon.updateAllSettings({ effort: 'auto' }), { ok: true, changed: [] }, '이미 자동 — 바뀐 슬롯 없음 · 로그 없음');
  assert.ok(!x.evs().some((e) => e[0] === '전체 설정'));
  assert.deepEqual(await x.mon.updateAllSettings({ effort: 'xhigh' }), { ok: true, changed: ['a'] });
  const a = x.mon.slots[0];
  assert.deepEqual([a.model, a.effort, a.autocompact], ['auto', 'xhigh', { enabled: true, window: 'auto', idle: 'on' }], '모델 · 자동 압축은 그대로');
  assert.deepEqual(x.evs().at(-1), ['전체 설정', 'effort xhigh · 세션 1개 · 쉴 때']);
  await x.mon.tick();
  assert.deepEqual([x.view().pending, x.st().restartIntent.reason, x.st().preCompact], [true, '설정 변경(effort xhigh)', undefined], 'effort 만 바뀌면 먼저 압축하지 않는다 (모델이 같아 캐시가 그대로)');

  // 모델 + effort + 자동 압축: 모델은 모드로 (슬롯은 「자동」 그대로) · 나머지는 슬롯에
  const y = world(t, { probe: async () => ({ result: 'available', detail: 'test', ms: 0, at: T0 }) });
  y.up(100);
  await y.mon.tick();
  assert.deepEqual(await y.mon.updateAllSettings({ model: 'fable', effort: 'max', autocompact: { enabled: false }, apply: 'now' }), { ok: true, changed: ['a'], mode: 'fable' });
  assert.deepEqual([y.state.mode, y.mon.slots[0].model, y.mon.slots[0].effort, y.mon.slots[0].autocompact], ['fable', 'auto', 'max', { enabled: false, window: 'auto', idle: 'on' }]);
  assert.ok(y.evs().some((e) => e[0] === '전체 설정' && e[1] === '모델 Fable · effort max · 자동 압축 꺼짐 · 세션 1개 · 지금'));
  assert.equal(y.st().applyWhen, 'now');
  await y.mon.tick();
  assert.deepEqual([y.calls.kills, y.st().preCompact.phase], [[100], 'running'], '모델이 바뀌니 먼저 압축 · 지금');
});

/** 떠 있는 claude 의 세션 상태를 바꾼다 (작업 중 · 쉼 — since = 그 상태가 된 때) */
const setStatus = (x, pid, status, since = x.getNow()) => sessionFile(x.home, { pid, sessionId: x.sid, cwd: path.join(x.ws, 'a'), status, startedAt: since, procStart: pstart(pid) });

test('기다리는 전환 전 압축은 실행 전에 다시 본다: 그사이 손으로 압축해 문맥이 줄었으면 또 압축하지 않고 바로 전환한다 (2026-11-30 — 넣을 때의 문맥으로 정한 것을 쉴 때까지 들고 있다가 또 압축했다)', async (t) => {
  const x = world(t);
  x.up(100);
  setStatus(x, 100, 'busy'); // 작업 중 — 쉴 때를 기다린다
  await x.mon.tick();
  x.mon.mode.returnToFable('auto-reset');
  await x.mon.tick();
  assert.deepEqual([x.mon.restarter.pendingOf('a').pre, x.calls.kills], [true, []], '전환 전 압축이 쉴 때를 기다린다');

  // 그사이 탭에서 손으로 /compact → 문맥 12k
  appendJsonl(x.file, [L.compact(x.getNow(), 'manual', 400_000, 12_000)]);
  setStatus(x, 100, 'idle');
  await x.mon.tick();
  assert.equal(x.view().actual.ctx, 12_000);
  assert.deepEqual([x.mon.restarter.pendingOf('a').pre, x.mon.restarter.pendingOf('a').reason, x.calls.kills], [undefined, '모델 전환(Opus → Fable)', []], '압축은 거두고 전환을 넣었다 (쉰 지 45초를 기다린다)');
  x.advance(46e3);
  await x.mon.tick();
  assert.deepEqual(x.calls.kills, [100]);
  assert.deepEqual([x.st().restartIntent.firstInput, x.st().restartIntent.keepSpec, x.st().preCompact], [null, undefined, undefined]);
  const p = await x.relaunch(101);
  assert.equal(p.spec.modelKey, 'fable');
  assert.deepEqual(x.evs().slice(-3), [
    ['전환 · Opus → Fable', ''],
    ['압축', '400k → 12k'],
    ['재시작', 'Fable'],
  ]);
});

test('마지막 응답 뒤에 이미 압축한 세션은 문맥이 기준을 넘어도 먼저 압축하지 않는다 (또 넣어도 압축할 것이 없다) — 그 뒤 응답이 오면 다시 문맥으로 정한다', async (t) => {
  const x = world(t, { config: { preSwitchCompact: { minTokens: 1000 } } }); // 기준을 낮게 둔 설정 — 압축한 뒤의 문맥(12k)도 기준을 넘는다
  x.up(100);
  appendJsonl(x.file, [L.compact(T0 - 600e3, 'manual', 400_000, 12_000)]);
  await x.mon.tick();
  assert.deepEqual([x.view().compacted, x.view().actual.ctx], [true, 12_000]);
  x.mon.mode.returnToFable('auto-reset');
  await x.mon.tick();
  assert.deepEqual([x.calls.kills, x.st().restartIntent.keepSpec, x.st().preCompact], [[100], undefined, undefined], '바로 전환');

  const y = world(t, { config: { preSwitchCompact: { minTokens: 1000 } } });
  y.up(100);
  appendJsonl(y.file, [L.compact(T0 - 600e3, 'manual', 400_000, 12_000), L.assistant(T0 - 300e3, 'claude-opus-5-5', { cc: 0, cr: 59_998 })]);
  await y.mon.tick();
  assert.deepEqual([y.view().compacted, y.view().actual.ctx], [false, 60_000]);
  y.mon.mode.returnToFable('auto-reset');
  await y.mon.tick();
  assert.deepEqual([y.calls.kills, y.st().restartIntent.keepSpec, y.st().preCompact.phase], [[100], true, 'running'], '압축 뒤에 대화가 이어졌다 → 먼저 압축');
});

test('시킨 압축(지금 압축 · 전체 압축)이 도는 중에 모델이 바뀌면 끊고 또 압축하지 않는다 — 그 압축이 끝나기를 기다렸다가 전환한다', async (t) => {
  const x = world(t);
  x.up(100);
  await x.mon.tick();
  assert.equal(x.mon.actions.requestRestart('a', { now: true, compact: true }).ok, true); // 대시보드의 지금 압축
  await x.mon.tick();
  const p1 = await x.relaunch(101);
  assert.deepEqual([p1.firstInput, p1.spec.modelKey, !!x.st().compactWatch], ['compact', 'opus', true]);
  setStatus(x, 101, 'busy'); // 압축하는 동안은 작업 중
  await x.mon.tick();

  x.mon.mode.returnToFable('auto-reset');
  await x.mon.tick();
  assert.deepEqual(x.calls.kills, [100], '도는 압축을 끊지 않는다');
  assert.deepEqual([x.st().preCompact.phase, x.st().preCompact.adopted, x.mon.restarter.pendingOf('a')], ['running', true, null]);
  assert.deepEqual([x.view().pending, x.view().compacting], [true, true]);

  appendJsonl(x.file, [L.compact(x.getNow(), 'manual', 400_000, 12_000)]);
  setStatus(x, 101, 'idle');
  x.advance(46e3);
  await x.mon.tick();
  assert.deepEqual(x.calls.kills, [100, 101], '압축이 끝났다 → 전환');
  assert.deepEqual([x.st().restartIntent.firstInput, x.st().restartIntent.reason, x.st().restartIntent.keepSpec], [null, '모델 전환(Opus → Fable)', undefined]);
  const p2 = await x.relaunch(102);
  assert.equal(p2.spec.modelKey, 'fable');
  await x.mon.tick();
  assert.deepEqual([x.view().pending, x.st().preCompact], [false, undefined]);
  assert.equal(x.st().restartHistory.length, 1, '손으로 누른 압축은 세지 않았으니 이 전환을 센다');
  assert.deepEqual(x.evs().slice(-5), [
    ['재시작', 'Opus · max · 압축'],
    ['전환 · Opus → Fable', ''],
    ['전환 전 압축', '돌고 있는 압축을 기다림'],
    ['압축', '400k → 12k'],
    ['재시작', 'Fable'],
  ]);
});

test('모델이 바뀌기를 기다리는 세션에 지금 압축 · 전체 압축을 누르면 지금 모델로 압축하고 그것을 전환 전 압축으로 삼는다 — 끝나면 전환 (코드 리뷰 2026-12-02)', async (t) => {
  // 전에는 목표 모델(Fable)로 띄워 /compact — 새 모델이 문맥 전체를 처음부터 읽었다 (전환 전 압축이 막으려던 것)
  const x = world(t);
  x.up(100);
  setStatus(x, 100, 'busy'); // 작업 중 — 전환이 쉴 때를 기다린다
  await x.mon.tick();
  x.mon.mode.returnToFable('auto-reset');
  await x.mon.tick();
  assert.deepEqual([x.view().pending, x.mon.restarter.pendingOf('a').pre, x.calls.kills], [true, true, []], '시험 준비');
  assert.equal(x.mon.actions.requestRestart('a', { now: true, compact: true }).ok, true); // 대시보드의 지금 압축
  await x.mon.tick();
  assert.deepEqual(x.calls.kills, [100]);
  const pc = x.st().preCompact;
  assert.deepEqual([x.st().restartIntent.firstInput, x.st().restartIntent.keepSpec, pc.phase, pc.adopted, pc.resume, pc.reason], ['compact', true, 'running', true, false, '모델 전환(Opus → Fable)']);
  const p1 = await x.relaunch(101);
  assert.deepEqual([p1.spec.modelKey, p1.firstInput], ['opus', 'compact'], '바뀌기 전 모델로');
  setStatus(x, 101, 'busy');
  x.advance(60e3);
  await x.mon.tick();
  assert.deepEqual([x.calls.kills, x.view().pending, x.view().compacting], [[100], true, true], '압축이 도는 동안은 기다린다');
  appendJsonl(x.file, [L.compact(x.getNow(), 'manual', 400_000, 12_000)]);
  setStatus(x, 101, 'idle');
  x.advance(46e3);
  await x.mon.tick();
  assert.deepEqual(x.calls.kills, [100, 101]);
  assert.deepEqual([x.st().restartIntent.firstInput, x.st().restartIntent.reason, x.st().restartIntent.keepSpec], [null, '모델 전환(Opus → Fable)', undefined], '전환의 이유 · 메시지는 압축 전에 적어 둔 것');
  assert.equal((await x.relaunch(102)).spec.modelKey, 'fable');
  await x.mon.tick();
  assert.deepEqual([x.view().pending, x.st().preCompact], [false, undefined]);
  assert.equal(x.st().restartHistory.length, 1, '손으로 누른 압축은 세지 않았으니 전환을 센다');

  // 전체 압축도 같다
  const y = world(t);
  y.up(100);
  setStatus(y, 100, 'busy');
  await y.mon.tick();
  y.mon.mode.returnToFable('auto-reset');
  await y.mon.tick();
  assert.equal((await y.mon.actions.restartAll({ compact: true, when: 'now' })).ok, true);
  await y.mon.tick();
  assert.deepEqual([y.calls.kills, y.st().restartIntent.keepSpec, y.st().preCompact.adopted], [[100], true, true]);
  assert.equal((await y.relaunch(101)).spec.modelKey, 'opus');
});

test('전환 전 압축을 탭에서 취소(Esc)하면 기한 10분을 기다리지 않는다: 작업 중이던 세션이 압축 흔적 없이 쉰 지 10초 → 그대로 전환 (기록에는 아무것도 안 남는다 · FINDINGS 10.60)', async (t) => {
  const x = world(t);
  x.up(100);
  await x.mon.tick();
  x.mon.mode.returnToFable('auto-reset');
  await x.mon.tick();
  await x.relaunch(101);
  const t1 = x.getNow();
  setStatus(x, 101, 'busy'); // 압축이 돈다
  x.advance(5e3);
  await x.mon.tick();
  assert.equal(x.st().compactWatch.busy, true);

  setStatus(x, 101, 'idle'); // Esc — 흔적 없이 쉰다
  x.advance(5e3);
  await x.mon.tick();
  assert.deepEqual([x.st().preCompact.phase, x.view().compacting], ['running', true], '쉰 지 10초 전에는 판단하지 않는다 (끝난 압축의 흔적이 늦게 읽힐 수 있다)');
  x.advance(6e3);
  await x.mon.tick();
  assert.deepEqual([x.st().preCompact.phase, x.st().compactWatch, x.view().compacting], ['failed', null, false]);
  assert.deepEqual(x.evs().at(-1), ['전환 전 압축 취소', '흔적 없이 멈춤 · 그대로 전환']);
  assert.deepEqual([x.mon.restarter.pendingOf('a').pre, x.calls.kills], [undefined, [100]], '전환을 넣었다 — 다시 압축하지 않는다 · 쉰 지 45초를 기다린다');
  x.advance(40e3);
  await x.mon.tick();
  assert.deepEqual(x.calls.kills, [100, 101]);
  const p = await x.relaunch(102);
  assert.equal(p.spec.modelKey, 'fable');
  assert.ok(x.getNow() - t1 < 120e3, '기한(10분)이 아니라 1분 안에');
  assert.ok(!x.evs().some((e) => e[0] === '전환 전 압축 실패'));
});

test('지금 압축을 탭에서 취소(Esc)하면 「압축 중」을 바로 거둔다 — 한 번도 작업 중으로 안 보였으면 판단하지 않는다 (기한대로)', async (t) => {
  const x = world(t);
  x.up(100);
  await x.mon.tick();
  x.mon.actions.requestRestart('a', { now: true, compact: true });
  await x.mon.tick();
  await x.relaunch(101);
  x.advance(60e3);
  await x.mon.tick();
  assert.deepEqual([x.view().compacting, x.evs().at(-1)], [true, ['재시작', 'Opus · max · 압축']], '작업 중을 못 봤다 → 기다린다');

  setStatus(x, 101, 'busy');
  await x.mon.tick();
  setStatus(x, 101, 'idle');
  x.advance(11e3);
  await x.mon.tick();
  assert.deepEqual([x.view().compacting, x.st().compactWatch, x.evs().at(-1)], [false, null, ['압축 취소', '흔적 없이 멈춤']]);
  x.advance(10 * 60e3);
  await x.mon.tick();
  assert.ok(!x.evs().some((e) => e[0] === '압축 흔적 없음'), '기한 경고는 없다');
  assert.deepEqual(x.calls.kills, [100], '다시 띄우지 않는다');
});

test('압축할 것이 없으면 (방금 압축한 세션 — 압축 줄이 안 생긴다) 기한을 기다리지 않는다: 전환 전 압축은 바로 전환 · 지금 압축은 바로 거둔다 · 탭에서 친 것은 적지 않는다', async (t) => {
  const x = world(t);
  x.up(100);
  await x.mon.tick();
  x.mon.mode.returnToFable('auto-reset');
  await x.mon.tick();
  await x.relaunch(101);
  appendJsonl(x.file, [L.compactNone(x.getNow())]);
  x.advance(5e3);
  await x.mon.tick();
  assert.deepEqual(x.calls.kills, [100, 101], '10분을 기다리지 않고 바로');
  const p = await x.relaunch(102);
  assert.equal(p.spec.modelKey, 'fable');
  assert.deepEqual(x.evs().slice(-2), [
    ['전환 전 압축', '압축할 것 없음 · 그대로 전환'],
    ['재시작', 'Fable'],
  ]);

  const y = world(t);
  y.up(100);
  await y.mon.tick();
  y.mon.actions.requestRestart('a', { now: true, compact: true });
  await y.mon.tick();
  await y.relaunch(101);
  await y.mon.tick();
  assert.equal(y.view().compacting, true);
  appendJsonl(y.file, [L.compactNone(y.getNow())]);
  await y.mon.tick();
  assert.deepEqual([y.view().compacting, y.st().compactWatch, y.evs().at(-1)], [false, null, ['압축', '압축할 것 없음']]);
  // 시킨 압축이 없을 때 탭에서 친 /compact 는 적지 않는다
  appendJsonl(y.file, [L.compactNone(y.getNow() + 1000)]);
  y.advance(5e3);
  await y.mon.tick();
  assert.deepEqual(y.evs().at(-1), ['압축', '압축할 것 없음']);
  assert.equal(y.evs().filter((e) => e[1] === '압축할 것 없음').length, 1);
});
