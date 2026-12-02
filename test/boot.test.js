'use strict';
/* --boot: 로그인 한 번에 한 번만 탭이 없는 슬롯을 띄운다 (SPEC 17 · 5)
 * 작업 스케줄러는 오류 뒤 다시 실행할 때도 같은 명령(--boot)을 쓴다 → 같은 로그인이면 건너뛴다 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { bootLaunch, logonId, watchParent, acquireLock } = require('../src/daemon.js');
const { tmp } = require('./helpers.js');

function fakeMonitor({ dryRun = false } = {}) {
  const calls = [];
  const m = {
    state: { bootLogonId: null },
    saved: 0,
    save() {
      this.saved++;
    },
    async launchMissing(reason) {
      calls.push(reason);
      return dryRun ? { launched: [], dryRun: true, would: ['a'] } : { launched: ['a'] };
    },
  };
  return { m, calls };
}
const fakeEvents = () => {
  const list = [];
  return { list, append: (e) => list.push(e) };
};

test('같은 로그인에서 데몬이 다시 뜨면 띄우지 않는다 · 새 로그인이면 띄운다', async () => {
  const { m, calls } = fakeMonitor();
  const ev = fakeEvents();
  await bootLaunch({ monitor: m, events: ev, getLogonId: async () => 'S-1-5-5-0-1' });
  assert.deepEqual(calls, ['boot']);
  assert.equal(m.state.bootLogonId, 'S-1-5-5-0-1');
  assert.equal(m.saved, 1);
  // 오류 뒤 작업 스케줄러가 다시 실행 (같은 로그인)
  assert.deepEqual(await bootLaunch({ monitor: m, events: ev, getLogonId: async () => 'S-1-5-5-0-1' }), { skipped: true });
  assert.deepEqual(calls, ['boot']);
  assert.deepEqual(
    ev.list.map((e) => [e.action, e.text]),
    [['띄우기 안 함', '같은 로그인']],
  );
  // 다시 로그인
  await bootLaunch({ monitor: m, events: ev, getLogonId: async () => 'S-1-5-5-0-2' });
  assert.deepEqual(calls, ['boot', 'boot']);
  assert.equal(m.state.bootLogonId, 'S-1-5-5-0-2');
});

test('로그인 ID 를 못 읽으면 띄운다 (기록 안 함) · dry-run 이면 기록하지 않는다', async () => {
  const a = fakeMonitor();
  await bootLaunch({ monitor: a.m, events: fakeEvents(), getLogonId: async () => null });
  await bootLaunch({ monitor: a.m, events: fakeEvents(), getLogonId: async () => Promise.reject(new Error('x')) });
  assert.deepEqual(a.calls, ['boot', 'boot']);
  assert.equal(a.m.state.bootLogonId, null);
  const b = fakeMonitor({ dryRun: true });
  await bootLaunch({ monitor: b.m, events: fakeEvents(), getLogonId: async () => 'S-1-5-5-0-1' });
  assert.equal(b.m.state.bootLogonId, null, 'dry-run 은 띄운 것이 아니다');
  assert.equal(b.m.saved, 0);
  // dry-run 인데 빠진 슬롯이 없어서 launchMissing 이 dryRun 표시 없이 끝난 경우도 적지 않는다
  const c = fakeMonitor();
  c.m.cfg = { dryRun: true };
  await bootLaunch({ monitor: c.m, events: fakeEvents(), getLogonId: async () => 'S-1-5-5-0-1' });
  assert.equal(c.m.state.bootLogonId, null);
});

test('logonId: whoami.exe /logonid 의 로그인 SID 만 받는다', async () => {
  const run = (out, err = null) => (exe, args, opts, cb) => {
    assert.ok(/[\\/]System32[\\/]whoami\.exe$/i.test(exe), exe);
    assert.deepEqual(args, ['/logonid']);
    assert.equal(opts.windowsHide, true);
    cb(err, out);
  };
  assert.equal(await logonId({ run: run('S-1-5-5-0-1252365\r\n') }), 'S-1-5-5-0-1252365');
  assert.equal(await logonId({ run: run('S-1-5-21-1-2-3\r\n') }), null);
  assert.equal(await logonId({ run: run('', new Error('x')) }), null);
});

test('watchParent: 부모 pid 가 없어지면 한 번만 알린다 · 잘못된 pid 는 보지 않는다', async () => {
  let alive = true;
  const gone = [];
  const t = watchParent((p) => gone.push(p), { ppid: 4321, every: 10, exists: (p) => (assert.equal(p, 4321), alive) });
  await new Promise((r) => setTimeout(r, 40));
  assert.deepEqual(gone, []);
  alive = false;
  await new Promise((r) => setTimeout(r, 60));
  assert.deepEqual(gone, [4321]);
  clearInterval(t);
  assert.equal(watchParent(() => {}, { ppid: 0 }), null);
  assert.equal(watchParent(() => {}, { ppid: 4 }), null);
});

test('실제 whoami /logonid', { skip: process.platform !== 'win32' }, async () => {
  assert.match(await logonId(), /^S-1-5-5-\d+-\d+$/);
});

/* ───── 하나만 돈다 (data/daemon.lock = pid + 실제 시작 시각 · SPEC 17 기동 2) ───── */
const deadPid = () =>
  new Promise((resolve) => {
    const c = spawn(process.execPath, ['-e', ''], { stdio: 'ignore', windowsHide: true });
    c.on('exit', () => resolve(c.pid));
  });

test('잠금: 처음이면 잡고 · 살아 있는 같은 데몬이 잡고 있으면 뜨지 않는다 · 놓으면 지운다', async (t) => {
  const cfg = { dataDir: tmp(t, 'csm-lock-') };
  const file = path.join(cfg.dataDir, 'daemon.lock');
  const release = await acquireLock(cfg);
  const lock = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(lock.pid, process.pid);
  assert.match(String(lock.start), /^\d{10,20}$/, '실제 시작 시각을 적는다');
  await assert.rejects(acquireLock(cfg), /이미 실행 중/);
  release();
  assert.equal(fs.existsSync(file), false);
});

test('잠금: 묻기가 실패하면 한 번 더 · 시작 시각 없이 적힌 잠금은 node 가 아니면 지난 것 · 지우기 전에 그사이 바뀌었는지 본다 (2026-12-02)', async (t) => {
  const cfg = { dataDir: tmp(t, 'csm-lock-') };
  const file = path.join(cfg.dataDir, 'daemon.lock');
  const OLD = 4321;
  const put = (o) => fs.writeFileSync(file, JSON.stringify(o));
  /** 가짜 묻기: 차례대로 답한다 (Error = 실패 · null = 없음 · 객체 = 그 프로세스) — 내 것은 늘 '111' */
  const asker = (answers) => async ([pid]) => {
    if (pid === process.pid) return new Map([[pid, { start: '111', name: 'node' }]]);
    const a = answers.shift();
    if (a instanceof Error) throw a;
    return a ? new Map([[pid, a]]) : new Map();
  };
  const lock = (answers) => acquireLock(cfg, { query: asker(answers), exists: (p) => p === OLD });
  // 한 번 실패한 뒤 같은 데몬 → 실행 중 · 두 번 실패 → 모르면 실행 중
  put({ pid: OLD, start: '999' });
  await assert.rejects(lock([new Error('cim'), { start: '999', name: 'node' }]), /이미 실행 중/);
  await assert.rejects(lock([new Error('cim'), new Error('cim')]), /이미 실행 중/);
  // 한 번 실패한 뒤 다른 프로세스(시작 시각이 다름) → 넘겨받는다
  let release = await lock([new Error('cim'), { start: '555', name: 'node' }]);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).pid, process.pid);
  release();
  // 시작 시각 없이 적힌 잠금: 그 pid 가 node 면 모르니 실행 중 · node 가 아니면 지난 것
  put({ pid: OLD, start: null });
  await assert.rejects(lock([{ start: '777', name: 'node' }]), /이미 실행 중/);
  release = await lock([{ start: '777', name: 'chrome' }]);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).pid, process.pid);
  release();
  // 지난 잠금을 보는 사이에 다른 기동이 새로 잡았다 → 그 잠금은 지우지 않고 다시 본다 (그 데몬이 실행 중)
  put({ pid: OLD, start: '1' });
  const other = { pid: OLD, start: '2' };
  const racing = async ([pid]) => {
    if (pid === process.pid) return new Map([[pid, { start: '111', name: 'node' }]]);
    if (JSON.parse(fs.readFileSync(file, 'utf8')).start === '1') put(other); // 묻는 동안 바뀜
    return new Map([[pid, { start: '2', name: 'node' }]]);
  };
  await assert.rejects(acquireLock(cfg, { query: racing, exists: (p) => p === OLD }), /이미 실행 중/);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), other, '새로 잡은 잠금은 그대로');
});

test('잠금: 지난 잠금(죽은 pid · 시작 시각이 다른 pid · 깨진 파일)은 넘겨받는다 · 남의 잠금은 놓을 때 지우지 않는다', async (t) => {
  const cfg = { dataDir: tmp(t, 'csm-lock-') };
  const file = path.join(cfg.dataDir, 'daemon.lock');
  for (const old of [{ pid: await deadPid(), start: '134389000000000001' }, { pid: process.pid, start: '1' }, '{ 깨짐']) {
    fs.writeFileSync(file, typeof old === 'string' ? old : JSON.stringify(old));
    const release = await acquireLock(cfg);
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).pid, process.pid, JSON.stringify(old));
    release();
  }
  const release = await acquireLock(cfg);
  fs.writeFileSync(file, JSON.stringify({ pid: 4242, start: 'x' })); // 그사이 다른 데몬이 잡았다
  release();
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).pid, 4242);
});
