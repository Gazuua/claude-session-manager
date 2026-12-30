'use strict';
/* 최신 PATH (win/env-path.js): 레지스트리의 시스템 · 사용자 PATH 를 다시 읽어 합친다 — 못 읽으면 그대로 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { withFreshPath, mergePaths, readRegistryPath } = require('../src/win/env-path.js');

test('합치기: 앞의 것이 먼저 · 같은 폴더는 한 번만 (대소문자 · 끝의 \\ 무시) · 빈 것은 뺀다', () => {
  assert.equal(mergePaths('C:\\A;C:\\b\\;;', 'c:\\a\\;D:\\New', null, ' C:\\B ;E:\\x'), 'C:\\A;C:\\b\\;D:\\New;E:\\x');
  assert.equal(mergePaths('', undefined), '');
});

test('최신 PATH: 시스템 → 사용자 → 지금 PATH 에만 있던 것 · PATH 키 이름은 있던 그대로 · env 는 건드리지 않는다', async () => {
  const run = async () => ({ machine: 'C:\\Windows\\system32;C:\\Program Files\\PowerShell\\7\\', user: 'C:\\Users\\한글\\bin' });
  const env = { Path: 'C:\\old-only;C:\\WINDOWS\\System32', OTHER: '1' };
  const out = await withFreshPath(env, { run });
  assert.deepEqual(out, { Path: 'C:\\Windows\\system32;C:\\Program Files\\PowerShell\\7\\;C:\\Users\\한글\\bin;C:\\old-only', OTHER: '1' });
  assert.equal(env.Path, 'C:\\old-only;C:\\WINDOWS\\System32');
  assert.deepEqual(Object.keys(await withFreshPath({ PATH: 'x' }, { run })), ['PATH'], '키 이름을 바꾸지 않는다 (PATH · Path 가 둘 다 생기지 않게)');
});

test('못 읽으면 지금 PATH 그대로 (띄우기를 막지 않는다): 실행 실패 · 이상한 출력 · 빈 값', async () => {
  const env = { Path: 'C:\\keep' };
  for (const run of [async () => Promise.reject(new Error('못 띄움')), async () => 'ok', async () => ({ machine: '', user: ' ' }), async () => null]) {
    assert.deepEqual(await withFreshPath(env, { run }), { Path: 'C:\\keep' });
  }
});

test('5.1 에 넘기는 환경 변수: PSModulePath 에서 PowerShell 7 의 모듈 폴더만 뺀다 (7 아래에서 불려도 5.1 명령이 깨지지 않게)', () => {
  const { ps51Env } = require('../src/win/proc.js');
  const env = {
    PSModulePath: 'C:\\Users\\u\\Documents\\PowerShell\\Modules;C:\\Program Files\\PowerShell\\Modules;c:\\program files\\powershell\\7\\Modules;C:\\Users\\u\\Documents\\WindowsPowerShell\\Modules;C:\\Program Files\\WindowsPowerShell\\Modules;C:\\WINDOWS\\system32\\WindowsPowerShell\\v1.0\\Modules;D:\\Tools\\Modules',
    OTHER: '1',
  };
  assert.deepEqual(ps51Env(env), {
    PSModulePath: 'C:\\Users\\u\\Documents\\WindowsPowerShell\\Modules;C:\\Program Files\\WindowsPowerShell\\Modules;C:\\WINDOWS\\system32\\WindowsPowerShell\\v1.0\\Modules;D:\\Tools\\Modules',
    OTHER: '1',
  });
  const none = { Path: 'x' };
  assert.equal(ps51Env(none), none, 'PSModulePath 가 없으면 그대로');
});

test('실제 레지스트리: 시스템 PATH 에 System32 가 있다', { skip: process.platform !== 'win32' }, async () => {
  const reg = await readRegistryPath();
  assert.ok(reg && /system32/i.test(reg.machine));
  // Windows PowerShell 이 읽은 것과 글자까지 같다 (펼친 값 뒤에 찌꺼기가 붙어 마지막 항목이 깨졌었다 · 2026-12-30)
  const { runPowerShell } = require('../src/win/proc.js');
  const out = await runPowerShell("'Machine','User' | ForEach-Object { [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([string][Environment]::GetEnvironmentVariable('Path', $_))) }", 20000);
  const [machine, user = ''] = String(out).split(/\r?\n/).map((x) => Buffer.from(x, 'base64').toString('utf8'));
  assert.deepEqual(reg, { machine, user });
});
