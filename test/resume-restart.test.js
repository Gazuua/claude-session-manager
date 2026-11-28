'use strict';
/* 이어서 진행 (SPEC 9 · 사용자 요청 2026-11-16): 데몬이 세션을 다시 띄울 때
 *   (모드가 Opus 로 바뀜 · 슬롯 설정 변경 · 수동 세션 재시작 · 옛 버전 세션 재시작)
 *   이어서 진행 메시지를 누구에게 보낼지 — all 모두(기본 · 전과 같음) · cut 끊긴 세션만 · none 없음
 * 슬롯 구성은 실제 쓰는 모양(하이브리드): 「자동」 메인 + Opus 고정 작업 세션
 * 래퍼는 시험이 흉내 낸다 — 끈 뒤 데몬에 묻고(plan) 새 claude 가 떴다고 알린다(report). 끄기는 가짜 (test/kit.js) */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { sessionFile, writeJsonl, appendJsonl, transcriptPath, uuid, L } = require('./helpers.js');
const { makeMonitor } = require('./kit.js');

const T0 = Date.parse('2026-11-16T03:00:00Z'); // 월요일 12:00 KST
const RESET = Math.floor(Date.parse('2026-11-21T04:00:00Z') / 1000); // 토요일 13:00 KST
const pstart = (pid) => `1343890000000${String(pid).padStart(5, '0')}`;
const SPEC = {
  fable: { modelKey: 'fable', model: 'fable', effort: null, autocompact: { enabled: true, window: 'auto' } },
  opus: { modelKey: 'opus', model: 'opus', effort: 'max', autocompact: { enabled: true, window: 'auto' } },
};
const MODEL_ID = { fable: 'claude-fable-5-2', opus: 'claude-opus-5-5' };
const HYBRID = [
  ['sm', 'auto', 60_000],
  ['main', 'auto', 400_000],
  ['inv', 'auto', 300_000],
  ['wt', 'opus', 80_000],
];

/** layout: [[id, 모델 정책, 문맥]] — 래퍼 200+i 가 claude 100+i 를 띄워 둔 탭 · 모두 쉰 지 1시간 · policy = 이어서 진행 (없으면 기본) */
function world(t, { layout = HYBRID, mode = 'fable', policy = null, config = {} } = {}) {
  const procs = new Map();
  const who = new Map(); // claude pid → 슬롯 (끈 것을 슬롯 이름으로 본다)
  const w = makeMonitor(t, {
    slots: layout.map(([id]) => ({ id, title: id, dir: id })),
    config: { dryRun: false, compactEnabled: true, restartGapSec: 0, ...config },
    now: T0,
    state: { mode, ...(policy ? { resumeOnRestart: policy } : {}) },
    ppid: (pid) => (procs.get(pid) || {}).ppid ?? 1,
    procQuery: async (pids) => new Map(pids.filter((p) => procs.has(p)).map((p) => [p, procs.get(p)])),
  });
  const S = {};
  layout.forEach(([id, model, ctx], i) => {
    w.mon.slots[i].model = model;
    const fam = model === 'auto' ? mode : model; // 지금 떠 있는 모델
    const s = (S[id] = { wp: 200 + i, pid: 0, sid: uuid(), cwd: path.join(w.ws, id) });
    s.file = transcriptPath(w.home, s.cwd, s.sid);
    procs.set(s.wp, { start: pstart(s.wp), name: 'node', ppid: 1 });
    writeJsonl(s.file, [L.assistant(T0 - 3600e3, MODEL_ID[fam], { cc: 0, cr: ctx - 2 })]); // 문맥 = input 2 + cache_read
    w.state.slots[id] = { wrapperPid: s.wp, wrapperStart: pstart(s.wp), sessionId: s.sid, launchedSpec: SPEC[fam] };
  });
  /** 래퍼가 claude 를 띄운 것처럼: 세션 목록 · 프로세스 · 데몬에 알림 (쉰 지 1시간으로) */
  const up = (id, pid, launchId = null) => {
    const s = S[id];
    if (s.pid) {
      fs.rmSync(path.join(w.home, 'sessions', `${s.pid}.json`), { force: true });
      procs.delete(s.pid);
    }
    s.pid = pid;
    who.set(pid, id);
    procs.set(pid, { start: pstart(pid), name: 'claude', ppid: s.wp });
    sessionFile(w.home, { pid, sessionId: s.sid, cwd: s.cwd, status: 'idle', startedAt: w.getNow() - 3600e3, procStart: pstart(pid) });
    w.mon.report({ slot: id, event: 'claude-start', wrapperPid: s.wp, claudePid: pid, launchId });
  };
  /** 데몬이 claude 를 끈 뒤 래퍼가 하는 일: 끝났다고 알리고 · 무엇을 띄울지 묻고 · 띄운다 → 실행 계획 */
  const relaunch = async (id) => {
    const s = S[id];
    w.mon.report({ slot: id, event: 'claude-exit', wrapperPid: s.wp, code: 1, ms: 60_000 });
    const p = await w.mon.plan({ slot: id, phase: 'exit', wrapperPid: s.wp });
    assert.equal(p.action, 'run', `${id}: 재시작 의도가 있어야 다시 띄운다`);
    up(id, s.pid + 1000, p.launchId);
    return p;
  };
  const setStatus = (id, status) => {
    const f = path.join(w.home, 'sessions', `${S[id].pid}.json`);
    fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), status, statusUpdatedAt: w.getNow() }));
  };
  layout.forEach(([id], i) => up(id, 100 + i));
  return {
    ...w,
    S,
    relaunch,
    setStatus,
    add: (id, lines) => appendJsonl(S[id].file, lines),
    killed: () => w.calls.kills.map((p) => who.get(p)),
    view: (id) => w.mon.viewById(id),
    st: (id) => w.state.slots[id],
    advance: (ms) => w.setNow(w.getNow() + ms),
    restarts: () =>
      w.events
        .read({ limit: 100 })
        .reverse()
        .filter((e) => e.action === '재시작')
        .map((e) => [e.slot, e.text]),
  };
}
/** 실행 계획의 끝이 이어서 진행 메시지인가 */
const prompted = (p) => /때문에 이 세션을 재시작했어/.test(String(p.args.at(-1)));

test('하이브리드 · 끊긴 세션만: Fable 한도 → 「자동」 메인만 Opus 로 · 끊긴 메인에만 이어서 진행 · Opus 고정 작업 세션은 그대로', async (t) => {
  const x = world(t, { policy: 'cut' });
  await x.mon.tick();
  assert.deepEqual(
    x.mon.snap.slots.map((v) => [v.id, v.target.model, v.launched.model, v.pending]),
    [
      ['sm', 'fable', 'fable', false],
      ['main', 'fable', 'fable', false],
      ['inv', 'fable', 'fable', false],
      ['wt', 'opus', 'opus', false],
    ],
    '시험 준비',
  );
  assert.equal(x.mon.snap.settings.resumeOnRestart, 'cut');

  // 작업 세션(Opus)이 일반 한도에 걸려도 모드는 바뀌지 않는다
  x.advance(15e3);
  x.add('wt', [L.generalLimit(x.getNow() - 5e3)]);
  await x.mon.tick();
  assert.deepEqual([x.state.mode, x.view('wt').status], ['fable', 'glimit']);

  // main 이 작업 중에 Fable 한도에 걸린다 · inv 는 아직 작업 중 (계정 단위라 곧 걸린다) · sm 은 쉬는 중
  x.setStatus('inv', 'busy');
  x.advance(15e3);
  x.add('main', [L.fableLimit(x.getNow() - 5e3, RESET)]);
  await x.mon.tick();
  assert.deepEqual([x.state.mode, x.state.modeReason], ['opus', 'auto-limit']);
  assert.deepEqual([x.view('sm').pending, x.view('main').status, x.view('inv').pending, x.view('wt').pending], [true, 'limit', true, false]);
  assert.equal(x.st('main').pendingResume, undefined, '누구에게 보낼지는 끄는 순간에 정한다');
  // 한 번에 하나: sm (쉬던 세션 — 메시지 없이)
  assert.deepEqual(x.killed(), ['sm']);
  const pSm = await x.relaunch('sm');
  assert.deepEqual([pSm.spec.modelKey, pSm.firstInput, pSm.args.slice(-4)], ['opus', null, ['--model', 'opus', '--effort', 'max']]);
  // main (한도로 멈춘 세션 — 기다리지 않고 · 이어서 진행)
  x.advance(15e3);
  await x.mon.tick();
  assert.deepEqual(x.killed(), ['sm', 'main']);
  const pMain = await x.relaunch('main');
  assert.deepEqual([pMain.spec.modelKey, pMain.firstInput, prompted(pMain)], ['opus', 'resume', true]);
  assert.match(pMain.args.at(-1), /모델 전환\(Fable → Opus\) 때문에/);
  // inv 는 작업 중이라 기다린다
  x.advance(15e3);
  await x.mon.tick();
  assert.deepEqual(x.killed(), ['sm', 'main']);
  // inv 도 한도에 걸려 멈춘다 → 바로 · 이어서 진행
  x.add('inv', [L.fableLimit(x.getNow() - 5e3, RESET)]);
  x.setStatus('inv', 'idle');
  x.advance(15e3);
  await x.mon.tick();
  assert.deepEqual(x.killed(), ['sm', 'main', 'inv']);
  assert.equal(prompted(await x.relaunch('inv')), true);

  x.advance(15e3);
  await x.mon.tick();
  assert.deepEqual(x.restarts(), [
    ['sm', 'Opus · max'],
    ['main', 'Opus · max · 이어서 진행'],
    ['inv', 'Opus · max · 이어서 진행'],
  ]);
  // 작업 세션은 건드리지 않았다
  assert.deepEqual([x.st('wt').restartIntent, x.view('wt').launched.model, x.view('wt').pending, x.calls.launches], [undefined, 'opus', false, []]);
  assert.deepEqual(x.mon.snap.slots.map((v) => v.pending), [false, false, false, false]);
});

test('모두 (기본 · 전과 같음): 쉬던 세션에도 보낸다', async (t) => {
  const x = world(t);
  await x.mon.tick();
  assert.equal(x.mon.snap.settings.resumeOnRestart, 'all');
  x.advance(15e3);
  x.add('main', [L.fableLimit(x.getNow() - 5e3, RESET)]);
  await x.mon.tick();
  assert.deepEqual(x.killed(), ['sm']);
  assert.equal(prompted(await x.relaunch('sm')), true);
});

test('없음: 한도로 끊긴 세션도 메시지 없이 Opus 로만 바꾼다 · 다시 띄운 뒤에는 「Fable 한도」로 보이지 않는다 (작업 재개를 보낼 수 있다)', async (t) => {
  const x = world(t, { layout: [HYBRID[1], HYBRID[3]], policy: 'none' });
  await x.mon.tick();
  x.advance(15e3);
  x.add('main', [L.fableLimit(x.getNow() - 5e3, RESET)]);
  await x.mon.tick();
  assert.deepEqual([x.state.mode, x.killed(), x.st('main').restartIntent.firstInput], ['opus', ['main'], null]);
  assert.deepEqual([x.view('main').status, x.view('main').cmds], ['limit', []], '끄기 전 점검에서는 한도로 멈춤');
  const p = await x.relaunch('main');
  assert.deepEqual([p.spec.modelKey, p.firstInput, prompted(p)], ['opus', null, false]);
  x.advance(15e3);
  await x.mon.tick();
  const v = x.view('main');
  assert.deepEqual([v.status, v.stopped, v.actual.family, v.pending], ['idle', null, 'opus', false], 'Fable 한도 뒤에 Opus 로 다시 띄웠다 — 응답이 없어도 멈춘 것이 아니다');
  assert.match(v.actual.model, /^Opus( \d|$)/, '이름은 그 계열에서 최근에 본 버전까지 (없으면 계열 이름)');
  assert.ok(v.cmds.includes('resume'), '대시보드에서 작업 재개를 보낼 수 있다');
  assert.deepEqual(x.restarts(), [['main', 'Opus · max']]);
});

test('슬롯 설정을 바꿔 다시 띄울 때도 같은 설정을 따른다 — 끊긴 세션 = 작업 중에 끈 것(지금 적용)', async (t) => {
  for (const [policy, busy, apply, first] of [
    [null, false, 'now', 'resume'], // 기본(모두): 전과 같다
    ['cut', false, 'now', null],
    ['cut', false, 'idle', null],
    ['cut', true, 'now', 'resume'],
    ['none', true, 'now', null],
  ]) {
    const name = `${policy || '기본'} · ${busy ? '작업 중' : '쉼'} · ${apply}`;
    const x = world(t, { layout: [['wt', 'auto', 80_000]], policy });
    if (busy) x.setStatus('wt', 'busy');
    await x.mon.tick();
    assert.deepEqual(x.mon.updateSlotSettings('wt', { model: 'opus', apply }), { ok: true, changed: true }, name);
    await x.mon.tick();
    assert.deepEqual([x.killed(), x.st('wt').restartIntent.firstInput], [['wt'], first], name);
    const p = await x.relaunch('wt');
    assert.deepEqual([p.spec.modelKey, p.firstInput, prompted(p)], ['opus', first, first === 'resume'], name);
  }
});

test('슬롯 설정을 바꾸면 앞서 정해 둔 것(복귀 때는 보내지 않음)을 지운다 — 새 이유에는 설정을 따른다', async (t) => {
  const x = world(t, { layout: [['main', 'auto', 60_000]], mode: 'opus' });
  x.setStatus('main', 'busy'); // 작업 중이라 복귀 재시작이 기다린다
  await x.mon.tick();
  await x.mon.mode.manual('fable', { force: true });
  await x.mon.tick();
  assert.deepEqual([x.killed(), x.st('main').pendingResume], [[], false]);
  x.mon.updateSlotSettings('main', { effort: 'high', apply: 'now' });
  assert.equal(x.st('main').pendingResume, undefined);
  await x.mon.tick();
  assert.deepEqual([x.killed(), x.st('main').restartIntent.firstInput, x.st('main').restartIntent.reason], [['main'], 'resume', '설정 변경(effort high)']);
});

test('수동 세션 재시작도 같은 설정을 따른다 — 쉬던 세션을 다시 띄우면 메시지 없이 · 작업 중에 끊으면 이어서 진행', async (t) => {
  for (const [policy, busy, first] of [
    [null, false, 'resume'], // 기본(모두): 전과 같다
    ['cut', false, null],
    ['cut', true, 'resume'],
    ['none', true, null],
  ]) {
    const name = `${policy || '기본'} · ${busy ? '작업 중' : '쉼'}`;
    const x = world(t, { layout: [['main', 'auto', 60_000]], policy });
    if (busy) x.setStatus('main', 'busy');
    await x.mon.tick();
    assert.equal(x.mon.requestRestart('main', { now: true }).ok, true, name);
    await x.mon.tick();
    assert.deepEqual([x.killed(), x.st('main').restartIntent.firstInput, x.st('main').restartIntent.reason], [['main'], first, '수동 재시작'], name);
    const p = await x.relaunch('main');
    assert.deepEqual([p.spec.modelKey, p.firstInput, prompted(p)], ['fable', first, first === 'resume'], name);
  }
});

test('옛 버전 세션 재시작(Claude Code 업데이트)도 같은 설정을 따른다 — 쉴 때 다시 띄우므로 「모두」일 때만 간다 · 한도로 멈춘 세션은 「끊긴 세션」에서도', async (t) => {
  for (const [policy, stopped, first] of [
    [null, false, 'resume'],
    ['cut', false, null],
    ['cut', true, 'resume'],
    ['none', true, null],
  ]) {
    const name = `${policy || '기본'} · ${stopped ? '한도로 멈춤' : '쉼'}`;
    const x = world(t, { layout: [['main', 'opus', 60_000]], policy }); // Opus 고정 (일반 한도로 멈춰도 모드와 상관없다)
    if (stopped) x.add('main', [L.generalLimit(T0 - 600e3)]);
    x.mon.updates.state.installed = '2.1.330'; // 떠 있는 세션은 2.1.322 (시험 세션 파일)
    await x.mon.tick();
    assert.deepEqual(x.mon.restartOutdated(), { ok: true, queued: ['main'] }, name);
    await x.mon.tick();
    assert.deepEqual([x.killed(), x.st('main').restartIntent.firstInput, x.st('main').restartIntent.reason], [['main'], first, 'Claude Code 업데이트'], name);
  }
});

test('설정은 끄는 순간의 값을 쓴다 — 기다리는 동안 바꾸면 바꾼 값으로', async (t) => {
  const x = world(t, { layout: [['main', 'auto', 60_000]] });
  x.setStatus('main', 'busy');
  await x.mon.tick();
  x.mon.requestRestart('main'); // 쉴 때 · 기본(모두)일 때 눌렀다
  await x.mon.tick();
  assert.deepEqual([x.killed(), x.mon.restarter.pendingOf('main').bySetting], [[], true], '작업 중 — 기다린다');
  x.mon.setResumeOnRestart('none');
  x.setStatus('main', 'idle');
  x.advance(60e3);
  await x.mon.tick();
  assert.deepEqual([x.killed(), x.st('main').restartIntent.firstInput], [['main'], null]);
});

test('Fable 복귀: 설정과 상관없이 쉬던 세션에는 안 보낸다 · 한도로 멈춰 있던 세션은 「없음」일 때만 안 보낸다', async (t) => {
  for (const [policy, stopped, first] of [
    ['all', false, null],
    ['cut', true, 'resume'],
    ['none', true, null],
  ]) {
    const name = `${policy} · ${stopped ? '멈춤' : '쉼'}`;
    const x = world(t, { layout: [['main', 'auto', 60_000]], mode: 'opus', policy });
    if (stopped) x.add('main', [L.generalLimit(T0 - 600e3)]);
    await x.mon.tick();
    await x.mon.mode.manual('fable', { force: true });
    assert.equal(x.st('main').pendingResume, first === 'resume', name);
    await x.mon.tick();
    assert.deepEqual([x.killed(), x.st('main').restartIntent.firstInput], [['main'], first], name);
    assert.equal((await x.relaunch('main')).spec.modelKey, 'fable', name);
  }
});

test('전환 전 압축을 거치는 설정 변경(Opus 고정 → 자동): 압축 뒤의 전환도 설정을 따른다', async (t) => {
  for (const [policy, first] of [
    [null, 'resume'],
    ['cut', null],
  ]) {
    const name = policy || '기본';
    const x = world(t, { layout: [['wt', 'opus', 400_000]], policy });
    await x.mon.tick();
    x.mon.updateSlotSettings('wt', { model: 'auto' });
    await x.mon.tick();
    assert.deepEqual([x.killed(), x.st('wt').restartIntent.firstInput, x.st('wt').preCompact.phase, x.st('wt').preCompact.resume], [['wt'], 'compact', 'running', undefined], name);
    assert.equal((await x.relaunch('wt')).spec.modelKey, 'opus', name);
    x.add('wt', [L.compact(x.getNow(), 'manual', 400_000, 12_000)]);
    x.advance(15e3);
    await x.mon.tick();
    assert.deepEqual([x.killed(), x.st('wt').restartIntent.firstInput], [['wt', 'wt'], first], name);
    const p = await x.relaunch('wt');
    assert.deepEqual([p.spec.modelKey, p.firstInput], ['fable', first], name);
  }
});

test('설정 바꾸기: 아는 값만 · 같은 값이면 그대로 · 로그와 화면 묶음에 바로', async (t) => {
  const x = world(t, { layout: [HYBRID[0]] });
  await x.mon.tick();
  assert.deepEqual(x.mon.setResumeOnRestart('cut'), { ok: true, changed: true });
  assert.deepEqual([x.state.resumeOnRestart, x.mon.snap.settings.resumeOnRestart], ['cut', 'cut']);
  assert.deepEqual(x.mon.setResumeOnRestart('cut'), { ok: true, changed: false });
  assert.deepEqual(x.mon.setResumeOnRestart('sometimes'), { ok: false, status: 400, error: 'resumeOnRestart' });
  assert.deepEqual(x.mon.setResumeOnRestart('none'), { ok: true, changed: true });
  assert.deepEqual(
    x.events.read({ kind: 'settings' }).reverse().map((e) => [e.action, e.text]),
    [
      ['이어서 진행', '끊긴 세션'],
      ['이어서 진행', '없음'],
    ],
  );
});
