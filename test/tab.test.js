'use strict';
/* 탭 래퍼 (SPEC 10) — WT 없이 래퍼를 자식 프로세스로 띄워 본다 (입출력은 파이프 · 가짜 claude)
 * 확인: 데몬에게 묻고 실행 · 끝나면 「세션 종료됨」에서 기다림 · Enter 다시 시작 · q 탭 닫기 ·
 *       재시작 의도 → 같은 래퍼가 바로 다시 띄움(--resume · 이어서 진행) · 종료 의도 → 래퍼도 끝 ·
 *       목록에서 빠짐 → 관리 끝(일반 탭처럼 --continue) · 데몬이 없으면 혼자 · 세션 전용 환경 변수는 넘기지 않음
 * 셸 탭 (--shell · 사용자 요청 2026-11-18): 같은 프로그램이 보통 PowerShell 안의 명령으로 돈다 —
 *       사용자가 끝내면 이것도 끝남(평소 프롬프트) · 끝나는 코드로 셸에 알림(87 닫기 · 88 · 89 목록에서 빠짐)
 *       맨 끝: 실제 PowerShell 7 을 창 없는 콘솔에 띄워 끝에서 끝까지 (탭이 열림 → claude → 프롬프트 → 데몬의 키 → 다시 띄움 → 닫힘) */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { loadConfig } = require('../src/config.js');
const { ensureToken } = require('../src/lib/store.js');
const { loadSlots } = require('../src/slots.js');
const { initialState } = require('../src/engine/state.js');
const { createServer } = require('../src/server/http.js');
const { makeApi } = require('../src/server/api.js');
const { resolveTabShell } = require('../src/win/launcher.js');
const { queryProcesses, processTable, pidExists } = require('../src/win/proc.js');
const { sendInput } = require('../src/win/console-input.js');
const { runOnce } = require('../src/win/once.js');
const { tmp, fakeHome, writeJsonl, L } = require('./helpers.js');
const { makeMonitor } = require('./kit.js');

/** 그 대화의 기록 파일을 만든다 (claude 가 메시지를 한 번 주고받은 것처럼) */
const makeTranscript = (ctx, sid) => writeJsonl(path.join(ctx.home, 'projects', 'proj-s1', `${sid}.jsonl`), [L.user(Date.now(), path.join(ctx.cfg.workspace, 's1'), sid)]);

const TAB = path.join(__dirname, '..', 'bin', 'tab.js');
const FAKE = path.join(__dirname, 'fixtures', 'fake-claude.js');
let port = Number(process.env.CSM_TEST_PORT) || 18780; // 나눠 돌릴 때 묶음마다 다른 자리에서

function setup(t, { plan, withDaemon = true, real = false }) {
  const root = tmp(t, 'csm-tab-');
  const ws = path.join(root, 'ws');
  fs.mkdirSync(path.join(ws, 's1'), { recursive: true });
  const home = fakeHome(t);
  const p = port++;
  const cfgFile = path.join(root, 'config.json');
  fs.writeFileSync(
    cfgFile,
    JSON.stringify({
      port: p,
      workspace: ws,
      claudeHome: home,
      dataDir: path.join(root, 'data'),
      claudePath: process.execPath,
      claudePrefixArgs: [FAKE],
      defaultSlots: [{ id: 's1', title: 's1', dir: 's1' }],
      allowedHosts: [`127.0.0.1:${p}`],
      dryRun: !real, // 실제 PowerShell 시험은 깨우는 키를 진짜로 넣는다 (끄기 · 띄우기는 그래도 가짜 · test/kit.js)
    }),
  );
  const cfg = loadConfig(cfgFile);
  const log = path.join(root, 'fake.log');
  const go = path.join(root, 'go');
  fs.mkdirSync(go);
  const env = {
    ...process.env,
    FAKE_CLAUDE_LOG: log,
    FAKE_CLAUDE_PLAN: plan,
    FAKE_CLAUDE_GO: go,
    CLAUDECODE: '1',
    CLAUDE_CODE_SESSION_ID: 'parent-session',
    CLAUDE_CODE_CHILD_SESSION: '1',
    CLAUDE_CODE_MESSAGING_TOKEN: 'secret-token',
    CLAUDE_CODE_EFFORT_LEVEL: 'max',
  };
  const ctx = { t, root, cfg, cfgFile, log, go, env, home };
  if (withDaemon) {
    const token = ensureToken(cfg.dataDir);
    const { slots } = loadSlots(cfg);
    // 래퍼 · 가짜 claude 는 실제 프로세스라 실제 시계로 · 끄기 · 입력 · 띄우기는 가짜 (test/kit.js)
    // real: 실제 PowerShell 시험 — 프로세스 조회와 입력을 진짜로 (대상은 이 시험이 띄운 창 없는 콘솔뿐)
    const outward = real ? { procQuery: queryProcesses, procTable: processTable, input: sendInput } : {};
    const { mon: monitor, events } = makeMonitor(t, { cfg, slotList: slots, realClock: true, ppid: () => null, ...outward });
    const server = createServer({ cfg, api: makeApi({ cfg, monitor, events, getSlots: () => monitor.slots, token }) });
    ctx.ready = new Promise((r) => server.listen(p, '127.0.0.1', r));
    t.after(() => server.close());
    Object.assign(ctx, { monitor, events, server });
  }
  return ctx;
}

function startTab(ctx, extra = []) {
  const child = spawn(process.execPath, [TAB, '--slot', 's1', '--config', ctx.cfgFile, ...extra], { env: ctx.env, stdio: ['pipe', 'pipe', 'pipe'] });
  // 시험이 실패하거나 시간이 넘어도 띄운 래퍼는 끝낸다 (남으면 시험 파일이 끝나지 않는다 · 시간 제한은 시험마다 60초)
  ctx.t.after(() => {
    if (child.exitCode === null && child.signalCode === null) child.kill();
  });
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (out += d));
  const waitFor = (re, ms = 10000) =>
    new Promise((resolve, reject) => {
      const t0 = Date.now();
      const iv = setInterval(() => {
        const m = out.match(re);
        if (m) {
          clearInterval(iv);
          resolve(m);
        } else if (Date.now() - t0 > ms) {
          clearInterval(iv);
          reject(new Error(`기다림 시간 초과: ${re}\n--- 출력:\n${out}`));
        }
      }, 20);
    });
  const count = (re) => (out.match(new RegExp(re, 'g')) || []).length;
  const exited = new Promise((r) => child.on('exit', (code) => r(code)));
  return { child, waitFor, count, exited, out: () => out };
}

const runs = (ctx) =>
  fs.existsSync(ctx.log)
    ? fs
        .readFileSync(ctx.log, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l))
    : [];

async function waitRuns(ctx, n, ms = 10000) {
  const t0 = Date.now();
  while (runs(ctx).length < n) {
    if (Date.now() - t0 > ms) throw new Error(`실행 ${n}번 기다림 초과`);
    await new Promise((r) => setTimeout(r, 20));
  }
  return runs(ctx);
}

test('데몬과 함께: 실행 → 끝나면 기다림 → Enter 다시 → q 닫기 · 환경 변수 정리', { timeout: 60000 }, async (t) => {
  const ctx = setup(t, { plan: 'exit:0,exit:3' });
  await ctx.ready;
  const tab = startTab(ctx);
  await tab.waitFor(/세션 종료됨/);
  let r = runs(ctx);
  assert.equal(r.length, 1);
  assert.equal(path.basename(r[0].cwd), 's1');
  assert.deepEqual(r[0].argv.slice(0, 2), ['--session-id', r[0].argv[1]], '대화가 없는 폴더 → 새 ID 로 시작');
  assert.match(r[0].argv[1], /^[0-9a-f-]{36}$/);
  assert.deepEqual(r[0].argv.slice(2), ['--name', 's1', '--model', 'fable', '--settings', '{"enableWorkflows":true}'], '새 대화의 이름 = 슬롯 이름 (탭 제목)');
  // effort 환경 변수도 넘기지 않는다 — 있으면 /effort 가 안 먹는다 (SPEC 8.3 · 그 값은 데몬이 --effort 로 · 이 시험의 데몬은 환경 변수가 없다)
  assert.deepEqual(r[0].env, { CLAUDECODE: null, CLAUDE_CODE_SESSION_ID: null, CLAUDE_CODE_CHILD_SESSION: null, CLAUDE_CODE_MESSAGING_TOKEN: null, CLAUDE_CODE_EFFORT_LEVEL: null });
  const st = ctx.monitor.state.slots.s1;
  assert.equal(st.sessionId, r[0].argv[1], '새로 정한 ID 를 기억');
  assert.equal(st.launchedSpec.model, 'fable');
  // 메시지 없이 끝난 대화(기록 없음) → 같은 ID 로 다시 --session-id
  tab.child.stdin.write('\n');
  await waitRuns(ctx, 2);
  await tab.waitFor(/세션 종료됨[\s\S]*세션 종료됨/);
  r = runs(ctx);
  assert.deepEqual(r[1].argv.slice(0, 2), ['--session-id', r[0].argv[1]], '기록이 없으면 --resume 이 실패하므로 같은 ID 로 새로');
  assert.equal(st.lastExit.code, 3);
  // 기록이 생긴 대화 → --resume
  makeTranscript(ctx, r[0].argv[1]);
  tab.child.stdin.write('\n');
  await waitRuns(ctx, 3);
  await tab.waitFor(/세션 종료됨[\s\S]*세션 종료됨[\s\S]*세션 종료됨/);
  assert.deepEqual(runs(ctx)[2].argv.slice(0, 2), ['--resume', r[0].argv[1]]);
  assert.ok(ctx.events.read().some((e) => e.action === '바로 끝남' && e.slot === 's1'), '바로 오류로 끝나면 경고');
  tab.child.stdin.write('q\n');
  assert.equal(await tab.exited, 0);
  assert.equal(ctx.monitor.state.slots.s1.wrapperPid, null);
});

test('재시작 의도: claude 가 끝나면 같은 래퍼가 바로 다시 띄운다 (--resume · 이어서 진행)', { timeout: 60000 }, async (t) => {
  const ctx = setup(t, { plan: 'wait,exit:0' });
  await ctx.ready;
  const tab = startTab(ctx);
  const [first] = await waitRuns(ctx, 1);
  makeTranscript(ctx, first.argv[1]);
  ctx.monitor.state.slots.s1.restartIntent = { reason: '모델 전환(Fable → Opus)', firstInput: 'resume', sessionId: first.argv[1], requestedAt: Date.now() };
  ctx.monitor.state.mode = 'opus';
  fs.writeFileSync(path.join(ctx.go, '0'), ''); // 강제로 끝난 것처럼
  const r = await waitRuns(ctx, 2);
  assert.deepEqual(r[1].argv.slice(0, 6), ['--resume', first.argv[1], '--model', 'opus', '--effort', 'max']);
  assert.deepEqual(r[1].argv.slice(6, 8), ['--settings', '{"enableWorkflows":true}']);
  assert.match(r[1].argv[8], /^세션 매니저가 모델 전환\(Fable → Opus\) 때문에/);
  assert.equal(ctx.monitor.state.slots.s1.restartIntent, undefined, '의도는 한 번 쓰면 지운다');
  await tab.waitFor(/세션 종료됨/);
  assert.equal(tab.count('세션 종료됨'), 1, '첫 종료에서는 기다리지 않고 바로 다시 띄웠다');
  assert.ok(ctx.events.read().some((e) => e.action === '재시작' && e.text === 'Opus · max · 이어서 진행'));
  tab.child.stdin.write('q\n');
  assert.equal(await tab.exited, 0);
});

test('슬롯 effort 를 정하면 --effort 로 그 값 · 부모의 CLAUDE_CODE_EFFORT_LEVEL 은 넘기지 않는다 (/effort 가 먹게 · SPEC 8.3)', { timeout: 60000 }, async (t) => {
  const ctx = setup(t, { plan: 'exit:0' });
  ctx.monitor.slots = ctx.monitor.slots.map((s) => ({ ...s, effort: 'low' }));
  await ctx.ready;
  const tab = startTab(ctx);
  const [r] = await waitRuns(ctx, 1);
  assert.equal(r.env.CLAUDE_CODE_EFFORT_LEVEL, null);
  assert.deepEqual(r.argv.slice(-4), ['--effort', 'low', '--settings', '{"enableWorkflows":true}']);
  await tab.waitFor(/세션 종료됨/);
  tab.child.stdin.write('q\n');
  assert.equal(await tab.exited, 0);
});

test('종료 의도: 래퍼도 끝난다 (탭이 닫힘)', { timeout: 60000 }, async (t) => {
  const ctx = setup(t, { plan: 'wait' });
  await ctx.ready;
  const tab = startTab(ctx);
  await waitRuns(ctx, 1);
  ctx.monitor.state.slots.s1.stopIntent = { requestedAt: Date.now() };
  fs.writeFileSync(path.join(ctx.go, '0'), '');
  assert.equal(await tab.exited, 0);
  assert.equal(tab.count('세션 종료됨'), 0);
  assert.equal(runs(ctx).length, 1);
});

test('「세션 종료됨」에서 기다리는 중에도 데몬의 재시작 · 종료 의도를 받는다 (키 없이)', { timeout: 60000 }, async (t) => {
  const ctx = setup(t, { plan: 'exit:0,exit:0' });
  await ctx.ready;
  const tab = startTab(ctx);
  const [first] = await waitRuns(ctx, 1);
  await tab.waitFor(/세션 종료됨/);
  makeTranscript(ctx, first.argv[1]); // 메시지가 있던 대화 (없으면 새 대화로 보고 이어서 진행을 보내지 않는다)
  ctx.monitor.state.slots.s1.restartIntent = { reason: '수동 재시작', firstInput: 'resume', sessionId: first.argv[1], requestedAt: Date.now() };
  const r = await waitRuns(ctx, 2, 8000);
  assert.match(r[1].argv.at(-1), /수동 재시작/);
  await tab.waitFor(/세션 종료됨[\s\S]*세션 종료됨/);
  ctx.monitor.state.slots.s1.stopIntent = { requestedAt: Date.now() };
  assert.equal(await tab.exited, 0, '종료 의도 → 래퍼도 끝남 (탭 닫힘)');
  assert.equal(runs(ctx).length, 2);
});

test('목록에서 빠짐: 관리 끝 · Enter 면 일반 탭처럼 --continue', { timeout: 60000 }, async (t) => {
  const ctx = setup(t, { plan: 'wait,exit:0' });
  await ctx.ready;
  const tab = startTab(ctx);
  await waitRuns(ctx, 1);
  ctx.monitor.slots = [];
  fs.writeFileSync(path.join(ctx.go, '0'), '');
  await tab.waitFor(/관리 끝[\s\S]*세션 종료됨/);
  tab.child.stdin.write('\n');
  const r = await waitRuns(ctx, 2);
  assert.deepEqual(r[1].argv, ['--continue']);
  assert.equal(path.basename(r[1].cwd), 's1');
  await tab.waitFor(/세션 종료됨[\s\S]*세션 종료됨/);
  tab.child.stdin.write('q\n');
  assert.equal(await tab.exited, 0);
});

test('데몬이 없으면 혼자: 파일을 읽기만 해서 띄우고 의도는 쓰지 않는다', { timeout: 60000 }, async (t) => {
  const ctx = setup(t, { plan: 'exit:0', withDaemon: false });
  fs.mkdirSync(ctx.cfg.dataDir, { recursive: true });
  const st = initialState();
  st.mode = 'opus';
  st.slots.s1 = { sessionId: '11111111-2222-3333-4444-555555555555', restartIntent: { reason: 'x', firstInput: 'resume', requestedAt: 123 } };
  fs.writeFileSync(path.join(ctx.cfg.dataDir, 'state.json'), JSON.stringify(st));
  makeTranscript(ctx, '11111111-2222-3333-4444-555555555555');
  const before = fs.readFileSync(path.join(ctx.cfg.dataDir, 'state.json'), 'utf8');
  const tab = startTab(ctx);
  await tab.waitFor(/데몬 없음[\s\S]*세션 종료됨/);
  const [r] = runs(ctx);
  assert.deepEqual(r.argv.slice(0, 4), ['--resume', '11111111-2222-3333-4444-555555555555', '--model', 'opus']);
  assert.equal(fs.readFileSync(path.join(ctx.cfg.dataDir, 'state.json'), 'utf8'), before, '상태 파일을 고치지 않는다');
  assert.equal(fs.existsSync(path.join(ctx.cfg.dataDir, 'slots.json')), false, '슬롯 파일도 만들지 않는다');
  assert.equal(runs(ctx).length, 1, '지우지 못한 의도로 다시 띄우지 않는다 (재시작 고리 방지)');
  tab.child.stdin.write('q\n');
  assert.equal(await tab.exited, 0);
});

test('claude 에 넘기는 PATH 는 띄울 때마다 최신 — 래퍼가 뜬 뒤 레지스트리에 생긴 항목도 보이고 · 래퍼가 갖고 있던 것은 잃지 않는다', { skip: process.platform !== 'win32', timeout: 60000 }, async (t) => {
  const { readRegistryPath } = require('../src/win/env-path.js');
  const ctx = setup(t, { plan: 'exit:0' });
  await ctx.ready;
  // 래퍼를 「옛 환경」으로 띄운다: PATH 에 표시용 폴더와 System32 뿐
  const key = Object.keys(ctx.env).find((k) => k.toLowerCase() === 'path');
  for (const k of Object.keys(ctx.env)) if (k.toLowerCase() === 'path') delete ctx.env[k];
  ctx.env[key || 'Path'] = `C:\\csm-old-only;${process.env.SystemRoot}\\System32`;
  // 견줄 레지스트리 값은 래퍼와 같은 환경으로 읽는다 — 레지스트리의 Path 가 %PATH% 처럼 환경 변수를 품고 있으면 읽는 프로세스의 값으로 펼쳐져서,
  // 이 시험 프로세스(PATH 가 긴)가 읽은 값은 래퍼가 읽은 값과 다르다 (시스템 Path 가 "%PATH%;…" 인 PC 에서 이 시험만 실패했다 · FINDINGS 10.55)
  const reg = await readRegistryPath({ run: (q, o) => runOnce(q, { ...o, spawnFn: (f, a, so) => spawn(f, a, { ...so, env: ctx.env }) }) });
  assert.ok(reg && reg.machine, '레지스트리의 시스템 PATH 를 읽을 수 있어야 한다');
  const norm = (p) => p.trim().toLowerCase().replace(/[\\/]+$/, '');
  const tab = startTab(ctx);
  try {
    await tab.waitFor(/세션 종료됨/);
    const got = runs(ctx)[0].path.split(';').map(norm);
    for (const p of `${reg.machine};${reg.user}`.split(';').filter((x) => x.trim())) assert.ok(got.includes(norm(p)), `레지스트리 PATH 의 ${p} 가 claude 에 보여야 한다`);
    assert.ok(got.includes('c:\\csm-old-only'), '래퍼가 갖고 있던 항목은 뒤에 남는다');
    assert.equal(new Set(got).size, got.length, '같은 폴더는 한 번만');
  } finally {
    tab.child.stdin.write('q\n'); // 실패해도 래퍼를 끝낸다 (남으면 시험이 끝나지 않는다)
    await tab.exited;
  }
});

/* ───── 셸 탭 (SPEC 10): 같은 프로그램을 --shell 로 — 보통 PowerShell 안의 명령 ───── */

test('셸 탭: 재시작 의도는 같은 프로그램이 바로 다시 띄우고 · 사용자가 끝내면 이것도 끝난다 (코드 0 · 「세션 종료됨」 없음 · 조용히)', { timeout: 60000 }, async (t) => {
  const ctx = setup(t, { plan: 'wait,exit:0' });
  await ctx.ready;
  const tab = startTab(ctx, ['--shell', '--phase', 'start']);
  const [first] = await waitRuns(ctx, 1);
  makeTranscript(ctx, first.argv[1]);
  ctx.monitor.state.slots.s1.restartIntent = { reason: '모델 전환(Fable → Opus)', firstInput: 'resume', sessionId: first.argv[1], requestedAt: Date.now() };
  ctx.monitor.state.mode = 'opus';
  fs.writeFileSync(path.join(ctx.go, '0'), ''); // 데몬이 끈 것처럼
  const r = await waitRuns(ctx, 2);
  assert.deepEqual(r[1].argv.slice(0, 6), ['--resume', first.argv[1], '--model', 'opus', '--effort', 'max']);
  // 두 번째는 스스로 끝난다(exit:0 = 사용자가 끝냄) → 의도가 없으니 이 프로그램도 끝난다
  assert.equal(await tab.exited, 0);
  assert.equal(tab.count('세션 종료됨'), 0);
  assert.equal(tab.out(), '', '보통 터미널에서 claude 를 친 것처럼 아무것도 남기지 않는다');
  const st = ctx.monitor.state.slots.s1;
  assert.deepEqual([st.wrapperPid, st.claudePid], [null, null], '끝났다고 알렸다 (탭은 셸로 남는다)');
  assert.equal(st.shellPid, undefined, '부모가 PowerShell 이 아니면(이 시험) 셸로 받아 두지 않는다');
  assert.equal(runs(ctx).length, 2);
});

test('셸 탭: 종료 의도 → 87 (셸이 보고 탭을 닫는다) · 목록에서 빠짐 → 88 (돌던 중) · 89 (막 뜸 — 아무것도 띄우지 않는다)', { timeout: 60000 }, async (t) => {
  const ctx = setup(t, { plan: 'wait,wait' });
  await ctx.ready;
  let tab = startTab(ctx, ['--shell']);
  await waitRuns(ctx, 1);
  ctx.monitor.state.slots.s1.stopIntent = { requestedAt: Date.now() };
  fs.writeFileSync(path.join(ctx.go, '0'), '');
  assert.equal(await tab.exited, 87);
  tab = startTab(ctx, ['--shell', '--phase', 'manual']);
  await waitRuns(ctx, 2);
  const slots = ctx.monitor.slots;
  ctx.monitor.slots = []; // 목록에서만 빼기
  fs.writeFileSync(path.join(ctx.go, '1'), '');
  assert.equal(await tab.exited, 88);
  tab = startTab(ctx, ['--shell', '--phase', 'manual']);
  assert.equal(await tab.exited, 89);
  assert.equal(runs(ctx).length, 2, '목록에서 빠진 뒤에는 띄우지 않는다 (셸이 보통 claude 를 띄운다)');
  assert.equal(tab.out(), '');
  ctx.monitor.slots = slots;
});

test('셸 탭 · 데몬 없음: 혼자 띄우되 남은 의도는 보지 않는다 (claude 를 칠 때마다 새 프로그램이라 한 번 쓴 의도를 기억하지 못한다)', { timeout: 60000 }, async (t) => {
  const ctx = setup(t, { plan: 'exit:0,exit:0', withDaemon: false });
  fs.mkdirSync(ctx.cfg.dataDir, { recursive: true });
  const st = initialState();
  const sid = '11111111-2222-3333-4444-555555555555';
  st.slots.s1 = { sessionId: sid, restartIntent: { reason: 'x', firstInput: 'resume', requestedAt: 123 }, stopIntent: { requestedAt: 124 } };
  fs.writeFileSync(path.join(ctx.cfg.dataDir, 'state.json'), JSON.stringify(st));
  makeTranscript(ctx, sid);
  for (let i = 1; i <= 2; i++) {
    const tab = startTab(ctx, ['--shell', '--phase', 'manual']);
    assert.equal(await tab.exited, 0, '탭을 닫지 않는다 (남은 종료 의도를 보지 않는다)');
    assert.match(tab.out(), /^Session Manager · s1 · 데몬 없음 · 혼자 띄움\r?\n$/);
    assert.equal(runs(ctx).length, i);
    // 데몬이 없으면 래퍼가 정한다 — 부모의 effort 환경 변수(max)를 --effort 로 (claude 에는 환경 변수로 넘기지 않는다)
    assert.deepEqual(runs(ctx)[i - 1].argv, ['--resume', sid, '--model', 'fable', '--effort', 'max', '--settings', '{"enableWorkflows":true}'], '이어서 진행 메시지를 다시 넣지 않는다');
  }
});

test('셸 탭: 데몬이 연결만 받고 답을 못 해도 claude 를 끝내면 프롬프트가 곧 돌아온다 (보고 2초 · 묻기 5초 — 전에는 8초씩 세 번 · 리뷰 2026-12-02)', async (t) => {
  const ctx = setup(t, { plan: 'exit:0', withDaemon: false });
  ensureToken(ctx.cfg.dataDir);
  // 처음 묻기(start)에만 답하고 그 뒤(보고 · 끝난 뒤 묻기)는 붙잡아 둔다 — 데몬의 이벤트 루프가 막힌 것처럼
  const held = [];
  const server = http.createServer((req, res) => {
    let s = '';
    req.on('data', (d) => (s += d));
    req.on('end', () => {
      held.push(req.url);
      const b = JSON.parse(s || '{}');
      if (req.url === '/internal/launch' && b.phase === 'start') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ action: 'run', claudePath: process.execPath, args: [FAKE], cwd: path.join(ctx.cfg.workspace, 's1'), title: 's1' }));
      }
    });
  });
  await new Promise((r) => server.listen(ctx.cfg.port, '127.0.0.1', r));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const tab = startTab(ctx, ['--shell', '--phase', 'start']);
  await waitRuns(ctx, 1);
  const t0 = Date.now();
  assert.equal(await tab.exited, 0);
  const ms = Date.now() - t0;
  assert.ok(ms < 12_000, `프롬프트까지 ${ms}ms`);
  assert.deepEqual(held.filter((u) => u !== '/internal/report').slice(0, 2), ['/internal/launch', '/internal/launch'], '끝난 뒤에도 물었다 (답이 없어 혼자 정함)');
  assert.ok(held.filter((u) => u === '/internal/report').length >= 2, 'claude 끝남 · 이 프로그램 끝남을 알리려 했다');
});

test('claudePath 가 .cmd 면 띄우지 않고 까닭을 남긴다 (전에는 「claude 실행 실패: EINVAL」 · 2026-12-02 리뷰)', { timeout: 60000 }, async (t) => {
  const ctx = setup(t, { plan: 'exit:0', withDaemon: false });
  ensureToken(ctx.cfg.dataDir);
  const cmd = path.join(ctx.root, 'npm', 'claude.cmd');
  fs.mkdirSync(path.dirname(cmd));
  fs.writeFileSync(cmd, '@echo off\r\nexit /b 0\r\n');
  const seen = [];
  const server = http.createServer((req, res) => {
    let s = '';
    req.on('data', (d) => (s += d));
    req.on('end', () => {
      const b = JSON.parse(s || '{}');
      seen.push([req.url, b.phase || b.event]);
      const plan = req.url === '/internal/launch' && b.phase === 'start' ? { action: 'run', claudePath: cmd, args: [], cwd: path.join(ctx.cfg.workspace, 's1'), title: 's1' } : { action: 'prompt' };
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(req.url === '/internal/launch' ? plan : {}));
    });
  });
  await new Promise((r) => server.listen(ctx.cfg.port, '127.0.0.1', r));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const tab = startTab(ctx, ['--shell', '--phase', 'start']);
  assert.equal(await tab.exited, 0);
  assert.match(tab.out(), /Session Manager · claude 실행 실패: claudePath 는 claude\.exe 경로 \(\.cmd · \.bat · \.ps1 안 됨\)/);
  assert.doesNotMatch(tab.out(), /EINVAL/);
  assert.ok(seen.some(([u, e]) => u === '/internal/report' && e === 'claude-exit'), '데몬에 끝남을 알린다');
  assert.ok(!seen.some(([, e]) => e === 'claude-start'), '띄우지 않았다');
});

/* ───── --step (2026-12-30): claude 는 셸이 바로 띄우고 · 이 프로그램은 직전 · 직후에만 돈다 ───── */

/** 한 번 돌리고 → { code, line(받은 한 줄 · 없으면 null), err } */
async function runStep(ctx, ...extra) {
  const child = spawn(process.execPath, [TAB, '--slot', 's1', '--config', ctx.cfgFile, '--step', ...extra], { env: ctx.env, stdio: ['pipe', 'pipe', 'pipe'] });
  let out = '';
  let err = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (err += d));
  const code = await new Promise((r) => child.on('close', r));
  assert.ok(/^[\x00-\x7e]*$/.test(out), '표준 출력은 ASCII 만 (셸이 받는 글자표는 PC 마다 다르다)');
  return { code, line: out.trim() ? JSON.parse(out) : null, err };
}

test('셸 탭 --step: 직전 = 무엇을 띄울지 한 줄 · 환경 변수는 다른 것만 · 직후 = 끝남을 알리고 다시 묻는다 · 끝나는 코드 87 · 88 · 89', { timeout: 60000 }, async (t) => {
  const ctx = setup(t, { plan: 'exit:0' });
  await ctx.ready;
  ctx.env.KEEP_ME = '그대로';
  const st = () => ctx.monitor.state.slots.s1;
  const a = await runStep(ctx, '--phase', 'start');
  assert.equal(a.code, 0);
  assert.equal(a.line.exe, process.execPath);
  assert.deepEqual(a.line.args.slice(0, 2), [FAKE, '--session-id']);
  assert.equal(path.basename(a.line.cwd), 's1');
  for (const k of ['CLAUDECODE', 'CLAUDE_CODE_SESSION_ID', 'CLAUDE_CODE_CHILD_SESSION', 'CLAUDE_CODE_MESSAGING_TOKEN', 'CLAUDE_CODE_EFFORT_LEVEL']) assert.ok(a.line.unset.includes(k), k);
  assert.deepEqual(Object.keys(a.line.set).filter((k) => !/^path$/i.test(k)), [], '바뀐 것은 PATH 뿐');
  assert.ok(!a.line.unset.includes('KEEP_ME'));
  assert.equal(st().pendingLaunch.launchId, a.line.launch);
  assert.deepEqual([st().wrapperPid, st().shellPid ?? null], [process.pid, null], '셸(이 프로그램의 부모)을 래퍼로 적는다 · PowerShell 이 아니면 셸로 보지 않는다');
  // 직후: 재시작 의도가 있으면 바로 다음 것을 준다 · 없으면 아무것도 (평소 프롬프트)
  const sid = a.line.args[2];
  makeTranscript(ctx, sid);
  ctx.monitor.report({ slot: 's1', event: 'claude-start', wrapperPid: process.pid, claudePid: 4242, launchId: a.line.launch });
  st().restartIntent = { reason: '수동 재시작', firstInput: 'resume', sessionId: sid, requestedAt: Date.now() };
  const b = await runStep(ctx, '--phase', 'exit', '--launch', a.line.launch, '--code', '1', '--ms', '61000');
  assert.deepEqual([b.code, b.line.args.slice(1, 3)], [0, ['--resume', sid]]);
  assert.match(b.line.args.at(-1), /수동 재시작/);
  assert.deepEqual([st().lastExit.code, st().lastExit.ms, st().claudePid], [1, 61000, null]);
  const c = await runStep(ctx, '--phase', 'exit', '--launch', b.line.launch, '--code', '0', '--ms', '5000');
  assert.deepEqual([c.code, c.line, st().wrapperPid], [0, null, null], '사용자가 끝냈다 → 평소 프롬프트 · 래퍼를 지운다 (깨우는 키가 갈 수 있게)');
  st().stopIntent = { requestedAt: Date.now() };
  assert.deepEqual(await runStep(ctx, '--phase', 'manual').then((x) => [x.code, x.line]), [87, null]);
  ctx.monitor.slots = [];
  assert.equal((await runStep(ctx, '--phase', 'manual')).code, 89);
  assert.equal((await runStep(ctx, '--phase', 'exit', '--code', '0')).code, 88);
});

test('셸 탭 --step · 데몬 없음: 혼자 정한다 — 그 claude 가 도는 동안 남겨진 의도만 본다 · 사람이 볼 글은 표준 오류로', { timeout: 60000 }, async (t) => {
  const ctx = setup(t, { plan: 'exit:0', withDaemon: false });
  loadSlots(ctx.cfg);
  const sid = '11111111-2222-4333-8444-555555555555';
  makeTranscript(ctx, sid);
  const file = path.join(ctx.cfg.dataDir, 'state.json');
  const put = (requestedAt) => fs.writeFileSync(file, JSON.stringify({ ...initialState(), slots: { s1: { sessionId: sid, restartIntent: { reason: '수동 재시작', firstInput: 'resume', sessionId: sid, requestedAt } } } }));
  put(Date.now() - 3000);
  const a = await runStep(ctx, '--phase', 'manual');
  assert.match(a.err, /데몬 없음 · 혼자 띄움/);
  assert.doesNotMatch(a.line.args.join(' '), /수동 재시작/, '뜨기 전의 의도는 보지 않는다');
  assert.equal((await runStep(ctx, '--phase', 'exit', '--code', '1', '--ms', '1000')).line, null, '그 claude 가 뜨기 전의 의도');
  put(Date.now() - 3000);
  assert.match((await runStep(ctx, '--phase', 'exit', '--code', '1', '--ms', '60000')).line.args.at(-1), /수동 재시작/, '도는 동안 남겨진 의도');
});

/* ───── 실제 PowerShell 7: 창 없는 콘솔(conhost --headless)에 셸 탭을 그대로 띄운다 (WT · 세션은 건드리지 않음) ───── */
const WIN = process.platform === 'win32';
const PWSH = WIN ? resolveTabShell(loadDefaults()) : null;
function loadDefaults() {
  const { buildConfig } = require('../src/config.js');
  return buildConfig({});
}
const TAB_PS1 = path.join(__dirname, '..', 'bin', 'tab.ps1');
const until = async (fn, what, ms = 30000) => {
  const t0 = Date.now();
  while (!(await fn())) {
    if (Date.now() - t0 > ms) throw new Error(`기다림 시간 초과: ${what}`);
    await new Promise((r) => setTimeout(r, 100));
  }
};

test('실제 셸 탭: 열리면 claude 가 뜨고 → 끝내면 평소 프롬프트 → 인자를 붙인 claude 는 그대로 → 데몬의 키로 다시 띄우고 → 종료 의도로 탭이 닫힌다', { skip: !PWSH && 'PowerShell 7 없음', timeout: 180000 }, async (t) => {
  const ctx = setup(t, { plan: 'exit:0,exit:0', real: true });
  await ctx.ready;
  // 보통 claude 흉내: PATH 맨 앞에 claude.cmd (받은 인자를 파일에 적는다) — 인자를 붙여 치면 이것이 돌아야 한다
  const bin = path.join(ctx.root, 'bin');
  fs.mkdirSync(bin);
  const plain = path.join(ctx.root, 'plain.txt');
  fs.writeFileSync(path.join(bin, 'claude.cmd'), `@echo off\r\necho %*> "${plain}"\r\n`);
  const key = Object.keys(ctx.env).find((k) => k.toLowerCase() === 'path') || 'Path';
  ctx.env[key] = `${bin};${ctx.env[key]}`;
  const tab = openShellTab(t, ctx);
  try {
    await realShellTab(ctx, { closed: tab.closed, plain });
  } finally {
    await tab.end();
  }
});

test('실제 셸 탭: 도는 동안 띄우는 프로그램이 남아 있지 않다 · 데몬이 claude 를 스스로 찾는다 · 강제로 끝나면 같은 탭에서 바로 다시 · 셸의 환경 변수와 폴더는 그대로', { skip: !PWSH && 'PowerShell 7 없음', timeout: 180000 }, async (t) => {
  const ctx = setup(t, { plan: 'wait,wait', real: true });
  await ctx.ready;
  const tab = openShellTab(t, ctx);
  const st = () => ctx.monitor.state.slots.s1 || {};
  const kids = async () => [...(await processTable())].filter(([, p]) => p.ppid === st().shellPid).map(([pid]) => pid);
  try {
    const [first] = await waitRuns(ctx, 1, 60000);
    await until(() => st().claudePid === first.pid, '데몬이 셸의 자식에서 claude 를 찾음', 15000);
    assert.deepEqual([st().wrapperPid === st().shellPid, !!st().wrapperStart, st().byHand], [true, true, false]);
    assert.ok(st().launchedSpec, '띄운 사양을 안다 (손으로 띄운 것이 아니다)');
    assert.deepEqual(await kids(), [first.pid], '셸 아래에는 claude 하나뿐');
    assert.deepEqual(first.env, { CLAUDECODE: null, CLAUDE_CODE_SESSION_ID: null, CLAUDE_CODE_CHILD_SESSION: null, CLAUDE_CODE_MESSAGING_TOKEN: null, CLAUDE_CODE_EFFORT_LEVEL: null });
    // 재시작: 의도를 남기고 끈다 → 키 없이 같은 셸에서 바로 다시
    makeTranscript(ctx, first.argv[1]);
    st().restartIntent = { reason: '따옴표 " 와 한글', firstInput: 'resume', sessionId: first.argv[1], requestedAt: Date.now() };
    const shell = st().shellPid;
    fs.writeFileSync(path.join(ctx.go, '0'), '');
    const second = (await waitRuns(ctx, 2, 30000))[1];
    assert.deepEqual(second.argv.slice(0, 2), ['--resume', first.argv[1]]);
    assert.match(second.argv.at(-1), /따옴표 " 와 한글/, '따옴표 · 한글이 든 인자가 그대로');
    await until(() => st().claudePid === second.pid, '다시 뜬 것도 찾음', 15000);
    assert.equal(st().shellPid, shell);
    fs.writeFileSync(path.join(ctx.go, '1'), '');
    await until(() => st().wrapperPid === null && st().claudePid === null, '프롬프트로 돌아옴');
    // 셸은 보통 PowerShell 그대로: 그동안만 바꾼 환경 변수 · 폴더가 되돌아왔다
    const out = path.join(ctx.root, 'env.txt');
    const was = path.join(ctx.root, 'path.txt'); // pwsh 는 뜰 때 제 폴더를 앞에 붙인다 → 끝이 같은가로 본다
    fs.writeFileSync(was, ctx.env[Object.keys(ctx.env).find((k) => k.toLowerCase() === 'path')]);
    await sendInput(shell, { text: `"$env:CLAUDECODE|$env:CLAUDE_CODE_SESSION_ID|$($env:Path.EndsWith((Get-Content -Raw '${was}')))|$PSNativeCommandArgumentPassing|$(Split-Path -Leaf $PWD)" | Set-Content '${out}'`, enter: true });
    await until(() => fs.existsSync(out) && fs.readFileSync(out, 'utf8').trim(), '셸이 답함');
    assert.deepEqual(fs.readFileSync(out, 'utf8').trim().split('|'), ['1', 'parent-session', 'True', 'Windows', 's1']);
  } finally {
    await tab.end();
  }
});

test('데몬의 답이 늦어 탭이 먼저 끊으면 종료 의도는 그대로 남는다 — 다음에 묻는 탭이 받는다 (FINDINGS 10.80)', { timeout: 60000 }, async (t) => {
  const ctx = setup(t, { plan: 'exit:0' });
  await ctx.ready;
  ctx.monitor.state.slots.s1 = { stopIntent: { requestedAt: Date.now() } };
  let answered = 0;
  const plan = ctx.monitor.wrappers.plan;
  ctx.monitor.wrappers.plan = async function (o) {
    const r = await plan.call(this, o);
    answered++;
    return r;
  };
  ctx.monitor.procQuery = () => new Promise(() => {});
  ctx.monitor.wrappers.adoptWaitMs = 400;
  const body = JSON.stringify({ slot: 's1', phase: 'start', wrapperPid: process.pid });
  const ask = (timeout) =>
    new Promise((resolve) => {
      const headers = { Host: `127.0.0.1:${ctx.cfg.port}`, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), 'X-CSM-Token': ensureToken(ctx.cfg.dataDir) };
      const req = http.request({ host: '127.0.0.1', port: ctx.cfg.port, path: '/internal/launch', method: 'POST', headers, timeout }, (res) => {
        let s = '';
        res.on('data', (d) => (s += d)).on('end', () => resolve(JSON.parse(s)));
      });
      req.on('timeout', () => req.destroy(new Error('timeout'))).on('error', () => resolve('끊음'));
      req.end(body);
    });
  assert.equal(await ask(100), '끊음');
  while (!answered) await new Promise((r) => setTimeout(r, 20));
  assert.ok(ctx.monitor.state.slots.s1.stopIntent, '아무도 못 받은 답에 의도를 쓰지 않는다');
  assert.deepEqual(await ask(5000), { action: 'stop' });
  assert.equal(ctx.monitor.state.slots.s1.stopIntent, undefined);
});

test('실제 셸 탭: 열리자마자 종료 의도를 받으면 그대로 닫힌다 (처음 띄우는 중에도 셸이 끝난다)', { skip: !PWSH && 'PowerShell 7 없음', timeout: 180000 }, async (t) => {
  const ctx = setup(t, { plan: 'exit:0', real: true });
  await ctx.ready;
  ctx.monitor.state.slots.s1 = { stopIntent: { requestedAt: Date.now() } };
  const tab = openShellTab(t, ctx);
  try {
    // 기다림 타이머는 unref — 닫힌 뒤에도 남아 있으면 이 시험 파일이 그만큼 더 산다 (전에는 tab.test.js 가 그래서 80초)
    const how = await Promise.race([tab.closed.then(() => 'closed'), new Promise((r) => setTimeout(() => r('still open'), 120000).unref())]);
    assert.equal(how, 'closed');
    assert.equal(runs(ctx).length, 0, 'claude 는 띄우지 않았다');
  } finally {
    await tab.end();
  }
});

/** 창 없는 콘솔에 셸 탭을 연다 (WT 가 여는 것과 같은 명령줄 · 프로필만 빼고)
 *  실패해도 · 시간이 넘어도 이 시험이 띄운 콘솔은 끝낸다 (남으면 임시 폴더를 쥐고 있어 정리가 막히고 시험이 끝나지 않는다) */
function openShellTab(t, ctx) {
  const host = spawn('conhost.exe', ['--headless', PWSH, '-NoLogo', '-NoProfile', '-NoExit', '-File', TAB_PS1, '-Slot', 's1', '-Config', ctx.cfgFile, '-Node', process.execPath], {
    cwd: path.join(ctx.cfg.workspace, 's1'),
    env: ctx.env,
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  host.stdout.resume();
  const closed = new Promise((r) => host.on('exit', r));
  const end = async () => {
    if (host.exitCode !== null) return;
    host.kill();
    await closed;
  };
  t.after(end);
  return { host, closed, end };
}

/** 실제 셸 탭 시험의 본문 (콘솔은 부른 쪽이 끝낸다) */
async function realShellTab(ctx, { closed, plain }) {
  const st = () => ctx.monitor.state.slots.s1 || {};
  const atPrompt = () => until(() => st().shellPid && st().shellStart && st().wrapperPid === null && st().claudePid === null, '프롬프트로 돌아옴');

  // 1. 탭이 열리면 claude 가 한 번 뜬다 → 끝나면(exit:0) 띄우는 프로그램도 끝나고 셸은 평소 프롬프트로 남는다
  const [first] = await waitRuns(ctx, 1, 60000);
  assert.equal(path.basename(first.cwd), 's1');
  assert.deepEqual(first.argv.slice(2), ['--name', 's1', '--model', 'fable', '--settings', '{"enableWorkflows":true}']);
  await atPrompt();
  const shellPid = st().shellPid;
  assert.ok(pidExists(shellPid), '셸은 살아 있다');
  assert.equal((await queryProcesses([shellPid])).get(shellPid).name.toLowerCase(), 'pwsh');
  makeTranscript(ctx, first.argv[1]);

  // 2. 인자를 붙인 claude 는 보통 claude 그대로 (세션 매니저를 거치지 않는다)
  await sendInput(shellPid, { text: 'claude --hello world', enter: true });
  await until(() => fs.existsSync(plain), '보통 claude 가 돎');
  assert.equal(fs.readFileSync(plain, 'utf8').trim(), '--hello world');
  assert.equal(runs(ctx).length, 1);

  // 3. 프롬프트에 무언가 쳐 둔 동안에는 키를 넣어도 실행하지 않는다 → 지우면 실행한다
  ctx.monitor.state.slots.s1.restartIntent = { reason: '수동 재시작', firstInput: 'resume', sessionId: first.argv[1], requestedAt: Date.now() };
  await sendInput(shellPid, { text: 'abc' });
  assert.equal(await ctx.monitor.nudger.poke('s1'), 'sent');
  await new Promise((r) => setTimeout(r, 2500));
  assert.equal(runs(ctx).length, 1, '사용자가 치던 것을 건드리지 않는다');
  await sendInput(shellPid, { esc: true }); // 사용자가 줄을 지움
  await until(async () => (await ctx.monitor.nudger.poke('s1')) === 'sent', '다시 넣음 (3초 간격)', 15000);
  const r = await waitRuns(ctx, 2, 30000);
  assert.deepEqual(r[1].argv.slice(0, 4), ['--resume', first.argv[1], '--model', 'fable']);
  assert.match(r[1].argv.at(-1), /수동 재시작/, '의도대로 이어서 진행 메시지');
  assert.equal(st().shellPid, shellPid, '같은 탭');
  await atPrompt();

  // 4. 종료 의도 → 키 → 탭이 닫힌다 (셸이 끝나고 콘솔도 끝난다)
  ctx.monitor.state.slots.s1.stopIntent = { requestedAt: Date.now() };
  await until(async () => (await ctx.monitor.nudger.poke('s1')) === 'sent', '종료 의도를 넣음', 15000);
  await closed;
  assert.equal(pidExists(shellPid), false, '셸이 끝났다');
  assert.equal(runs(ctx).length, 2);
}
