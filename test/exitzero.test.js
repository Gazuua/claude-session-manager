'use strict';
/* 기존 탭 교체에서 cmd 를 종료 코드 0 으로 끝내기 (FINDINGS 10.16 · SPEC 11)
 * - 같은 핸들로 이름(cmd.exe) · 실제 시작 시각을 확인한 뒤에만 끝낸다
 * - Windows 에서는 이 테스트가 띄운 cmd.exe · node 로 실제로 확인한다 (다른 프로세스는 건드리지 않음) */
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { endLegacy } = require('../src/engine/cutover.js');
const { exitZero, exitZeroScript, killedOf } = require('../src/win/kill.js');
const { queryProcesses } = require('../src/win/proc.js');

const WIN = process.platform === 'win32';

test('스크립트: pid · 시작 시각을 검사하고 · 이름과 시작 시각을 같은 핸들로 확인한다', () => {
  assert.throws(() => exitZeroScript(4, '134388000000000501'));
  assert.throws(() => exitZeroScript(1.5, '134388000000000501'));
  assert.throws(() => exitZeroScript(1234, 'c1'));
  assert.throws(() => exitZeroScript(1234, '1; Stop-Process'));
  const s = exitZeroScript(1234, '134388000000000501');
  assert.ok(s.trimEnd().endsWith('[CsmExitZero]::Run(1234, 134388000000000501)'));
  assert.ok(s.includes('EndsWith("\\\\cmd.exe"'));
  assert.ok(s.includes('if (c != start) return "start";'));
  assert.ok(s.includes('TerminateProcess(h, 0)'));
});

test('결과: ok 만 성공 · 나머지는 그 이유를 code 로', async () => {
  await exitZero(1234, '134388000000000501', { run: async () => 'ok\r\n' });
  await assert.rejects(exitZero(1234, '134388000000000501', { run: async () => 'start\r\n' }), (e) => e.code === 'start');
  await assert.rejects(exitZero(1234, '134388000000000501', { run: async () => '' }), (e) => e.code === 'none');
  let ran = false;
  await assert.rejects(exitZero(0, '1', { run: async () => ((ran = true), 'ok') }));
  assert.equal(ran, false, '잘못된 값이면 PowerShell 을 부르지 않는다');
});

test('endLegacy: cmd 탭 = claude taskkill → cmd 코드 0 · 실패하면 cmd taskkill · PowerShell 탭 = claude 만', async () => {
  const log = [];
  const fns = (zeroFails = false, claudeFails = false) => ({
    kill: async (pid) => {
      log.push(['kill', pid]);
      if (claudeFails && pid === 11) throw new Error('gone');
    },
    endZero: async (pid, start) => {
      log.push(['zero', pid, start]);
      if (zeroFails) throw Object.assign(new Error('x'), { code: 'name' });
    },
  });
  const cmd = { kind: 'cmd', claudePid: 11, killPid: 501, killStart: '134388000000000501' };
  assert.deepEqual(await endLegacy(cmd, fns()), { tabClosed: true });
  assert.deepEqual(log.splice(0), [
    ['kill', 11],
    ['zero', 501, '134388000000000501'],
  ]);
  assert.deepEqual(await endLegacy(cmd, fns(true)), { tabClosed: false, why: 'name' });
  assert.deepEqual(log.splice(0), [
    ['kill', 11],
    ['zero', 501, '134388000000000501'],
    ['kill', 501],
  ]);
  assert.deepEqual(await endLegacy(cmd, fns(false, true)), { tabClosed: true }, 'claude 가 이미 없어도 cmd 는 끝낸다');
  log.splice(0);
  assert.deepEqual(await endLegacy({ kind: 'shell', claudePid: 13, killPid: 13 }, fns()), { tabClosed: null });
  assert.deepEqual(log.splice(0), [['kill', 13]]);
});

/** 이 테스트가 띄운 프로세스의 실제 시작 시각 */
async function startOf(pid) {
  const p = (await queryProcesses([pid])).get(pid);
  assert.ok(p, `pid ${pid}`);
  return p.start;
}

test('실제: 이 테스트가 띄운 cmd.exe 를 종료 코드 0 으로 · 시작 시각이 다르면 거부', { skip: !WIN, timeout: 60000 }, async () => {
  const c = spawn('cmd.exe', ['/d', '/k'], { windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'] });
  const exited = new Promise((r) => c.on('exit', (code) => r(code)));
  try {
    const start = await startOf(c.pid);
    await assert.rejects(exitZero(c.pid, String(BigInt(start) + 1n)), (e) => e.code === 'start');
    await exitZero(c.pid, start);
    assert.equal(await exited, 0);
  } finally {
    if (c.exitCode === null) c.kill();
  }
});

test('실제: cmd.exe 가 아니면 끄지 않는다', { skip: !WIN, timeout: 60000 }, async () => {
  const n = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { windowsHide: true, stdio: 'ignore' });
  try {
    const start = await startOf(n.pid);
    await assert.rejects(exitZero(n.pid, start), (e) => e.code === 'name');
    assert.equal(n.exitCode, null, '살아 있다');
  } finally {
    n.kill();
  }
});

test('taskkill 이 끈 것 읽기: 줄마다 PID · 부모 PID (Windows 언어와 상관없이 숫자만 · 데몬 로그 한 줄 · FINDINGS 10.75)', () => {
  const ko = '성공: PID 10812인 프로세스(PID 36052의 자식 프로세스)가 종료되었습니다.\r\n성공: PID 36052인 프로세스(PID 23260의 자식 프로세스)가 종료되었습니다.\r\n';
  assert.deepEqual(killedOf(ko), [
    { pid: 10812, ppid: 36052 },
    { pid: 36052, ppid: 23260 },
  ]);
  assert.deepEqual(killedOf('SUCCESS: The process with PID 5 (child process of PID 4) has been terminated.'), [{ pid: 5, ppid: 4 }]);
  assert.deepEqual(killedOf(''), []);
  assert.deepEqual(killedOf(undefined), []);
});
