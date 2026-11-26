'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { readSessionFiles, Liveness, matchSlots } = require('../src/claude/registry.js');
const { fakeHome, sessionFile, uuid } = require('./helpers.js');

test('세션 목록: 숫자.json 만 · 필요한 필드만 · .key 파일은 열지 않는다', (t) => {
  const home = fakeHome(t);
  sessionFile(home, { pid: 101, sessionId: uuid(), cwd: 'C:\\w\\a' });
  sessionFile(home, { pid: 102, sessionId: uuid(), cwd: 'C:\\w\\b', status: 'busy' });
  fs.writeFileSync(path.join(home, 'sessions', '103.json'), '{ broken');
  fs.writeFileSync(path.join(home, 'sessions', '104.json'), JSON.stringify({ pid: 104, sessionId: 'nope', cwd: 'rel', procStart: 'x', status: 'zzz' }));
  const opened = [];
  const orig = fs.readFileSync;
  fs.readFileSync = function (p, ...rest) {
    opened.push(String(p));
    return orig.call(fs, p, ...rest);
  };
  let r;
  try {
    r = readSessionFiles(home);
  } finally {
    fs.readFileSync = orig;
  }
  assert.equal(opened.filter((p) => p.endsWith('.key')).length, 0, '.key 파일을 열면 안 된다');
  assert.deepEqual(r.entries.map((e) => e.pid).sort(), [101, 102]);
  assert.deepEqual(r.errors.map((e) => e.file).sort(), ['103.json', '104.json']);
  assert.deepEqual(r.notices, []);
  const all = JSON.stringify(r.entries);
  for (const bad of ['SECRET-PIPE', 'SECRET-BRIDGE', 'SECRET-DOMAIN', 'messagingSocketPath', 'bridgeSessionId']) assert.ok(!all.includes(bad), `${bad} 가 남으면 안 된다`);
});

test('세션 목록 폴더가 없으면 빈 목록', (t) => {
  const home = fakeHome(t);
  fs.rmSync(path.join(home, 'sessions'), { recursive: true });
  assert.deepEqual(readSessionFiles(home), { entries: [], errors: [], notices: [] });
});

test('status 가 처음 보는 값이면 버리지 않고 작업 중으로 본다 (같은 대화를 또 띄우지 않게)', (t) => {
  const home = fakeHome(t);
  sessionFile(home, { pid: 201, sessionId: uuid(), cwd: 'C:\\w\\a', status: 'pondering' });
  sessionFile(home, { pid: 202, sessionId: uuid(), cwd: 'C:\\w\\b', status: 42 });
  const r = readSessionFiles(home);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(
    r.entries.map((e) => [e.pid, e.status, e.statusRaw]).sort(),
    [
      [201, 'busy', 'pondering'],
      [202, 'busy', 42],
    ],
  );
  assert.deepEqual(r.notices.map((n) => n.status).sort(), ['number', 'pondering']);
});

test('아는 값 waiting(답 대기) · shell(백그라운드 셸)은 경고 없이 작업 중 + 이유 · Remote Control id 는 형식이 맞을 때만', (t) => {
  const home = fakeHome(t);
  const ok = 'session_01TESTabcdefGHIJKLmnopQR';
  sessionFile(home, { pid: 301, sessionId: uuid(), cwd: 'C:\\w\\a', status: 'waiting', extra: { waitingFor: 'dialog open', bridgeSessionId: ok } });
  sessionFile(home, { pid: 302, sessionId: uuid(), cwd: 'C:\\w\\b', status: 'shell', extra: { bridgeSessionId: 'session_x"><script>' } });
  const r = readSessionFiles(home);
  assert.deepEqual(r.notices, []);
  const by = new Map(r.entries.map((e) => [e.pid, e]));
  assert.deepEqual([by.get(301).status, by.get(301).statusRaw, by.get(301).waitingFor, by.get(301).rc], ['busy', 'waiting', 'dialog open', ok]);
  assert.deepEqual([by.get(302).status, by.get(302).statusRaw, by.get(302).rc], ['busy', 'shell', undefined]);
  assert.ok(!JSON.stringify(r.entries).includes('bridgeSessionId'), '원래 이름 · 값 그대로는 남기지 않는다');
});

test('생존 확인: 시작 시각이 procStart 와 같아야 산 것 · 다르면 지난 파일 · 못 물으면 unverified', async () => {
  let calls = 0;
  let fail = false;
  const actual = new Map([
    [1, { start: '111', name: 'claude', ppid: 9 }],
    [2, { start: '999', name: 'notepad', ppid: 9 }],
  ]);
  const lv = new Liveness({
    exists: (pid) => pid !== 3,
    query: async (pids) => {
      calls++;
      if (fail) throw new Error('powershell down');
      return new Map(pids.filter((p) => actual.has(p)).map((p) => [p, actual.get(p)]));
    },
  });
  const entries = [
    { pid: 1, procStart: '111' },
    { pid: 2, procStart: '222' },
    { pid: 3, procStart: '333' },
  ];
  const r = await lv.check(entries);
  assert.deepEqual(
    [r.get(1).alive, r.get(1).verified, r.get(1).ppid],
    [true, true, 9],
  );
  assert.equal(r.get(2).alive, false, 'pid 재사용 (시작 시각 다름)');
  assert.equal(r.get(3).alive, false, '프로세스 없음');
  assert.equal(calls, 1);
  await lv.check([{ pid: 1, procStart: '111' }]);
  assert.equal(calls, 1, '확인한 것은 캐시');
  fail = true;
  const r2 = await lv.check([{ pid: 5, procStart: '555' }]);
  assert.deepEqual([r2.get(5).alive, r2.get(5).verified], [true, false]);
  assert.ok(lv.lastError);
});

test('슬롯 짝짓기: 폴더(대소문자 무시) · 대화형(cli)만 · 같은 폴더 여럿이면 늦게 뜬 것 + 경고', () => {
  const slots = [
    { id: 'a', dir: 'proj-a' },
    { id: 'b', dir: 'proj-b' },
    { id: 'c', dir: 'proj-c' },
  ];
  const ws = 'C:\\w';
  const entries = [
    { pid: 1, cwd: 'c:\\W\\Proj-A', entrypoint: 'cli', startedAt: 10 },
    { pid: 2, cwd: 'C:\\w\\proj-b', entrypoint: 'sdk-cli', startedAt: 10 }, // print 모드 (probe 등)
    { pid: 3, cwd: 'C:\\w\\proj-c', entrypoint: 'cli', startedAt: 10 },
    { pid: 4, cwd: 'C:\\w\\proj-c\\', entrypoint: 'cli', startedAt: 20 },
    { pid: 5, cwd: 'C:\\w\\other', entrypoint: 'cli', startedAt: 10 },
  ];
  const live = new Map(entries.map((e) => [e.pid, { alive: true }]));
  const { bySlot, others, warnings } = matchSlots(slots, entries, live, ws);
  assert.equal(bySlot.get('a').pid, 1);
  assert.equal(bySlot.has('b'), false);
  assert.equal(bySlot.get('c').pid, 4);
  assert.deepEqual(warnings.map((w) => w.slot), ['c']);
  assert.deepEqual(others.map((e) => e.pid).sort(), [2, 5]);
});
