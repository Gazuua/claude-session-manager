'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { readSessionFiles, lastingErrors, liveKey, Liveness, matchSlots } = require('../src/claude/registry.js');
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
  // 상태 값이 아예 없으면 막 뜬 세션 — 작업 중으로 보되 알리지 않는다 (파일을 만들고 곧 상태를 적는다)
  const home2 = fakeHome(t);
  sessionFile(home2, { pid: 203, sessionId: uuid(), cwd: 'C:\\w\\c' });
  const f = path.join(home2, 'sessions', '203.json');
  const j = JSON.parse(fs.readFileSync(f, 'utf8'));
  delete j.status;
  fs.writeFileSync(f, JSON.stringify(j));
  const r2 = readSessionFiles(home2);
  assert.deepEqual([r2.entries.map((e) => [e.pid, e.status]), r2.notices], [[[203, 'busy']], []]);
});

test('못 읽은 파일: 이어질 때만 알린다 (써지는 순간에 읽으면 한 번은 깨져 보인다)', () => {
  const seen = new Map();
  const bad = [{ file: '7.json', error: 'parse' }];
  assert.deepEqual(lastingErrors(seen, bad, 1000), [], '처음 본 것은 아직');
  assert.deepEqual(lastingErrors(seen, bad, 6000), [], '5초 — 아직');
  assert.deepEqual(lastingErrors(seen, bad, 11_000), bad, '10초 넘게 이어지면 알린다');
  assert.deepEqual(lastingErrors(seen, [], 12_000), []);
  assert.equal(seen.size, 0, '나았으면 잊는다');
  assert.deepEqual(lastingErrors(seen, bad, 13_000), [], '다시 깨지면 처음부터 잰다');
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
  const [one, two, three] = entries.map((e) => r.get(liveKey(e)));
  assert.deepEqual(
    [one.alive, one.verified, one.ppid],
    [true, true, 9],
  );
  assert.equal(two.alive, false, 'pid 재사용 (시작 시각 다름)');
  assert.equal(three.alive, false, '프로세스 없음');
  assert.equal(calls, 1);
  await lv.check([{ pid: 1, procStart: '111' }]);
  assert.equal(calls, 1, '확인한 것은 캐시');
  fail = true;
  const five = (await lv.check([{ pid: 5, procStart: '555' }])).get('5:555');
  assert.deepEqual([five.alive, five.verified], [true, false]);
  assert.ok(lv.lastError);
});

test('생존 확인: 그 pid 를 다른 프로세스가 쓰는 것을 한 번 보면 다시 묻지 않는다 — 못 묻는 점검에서도 지난 세션이 되살아나지 않는다 (FINDINGS 10.80)', async () => {
  let now = 0;
  let calls = 0;
  let fail = false;
  let there = true;
  let start = '999';
  const lv = new Liveness({ now: () => now, exists: () => there, query: async (pids) => {
    calls++;
    if (fail) throw new Error('timeout');
    return new Map(start ? pids.map((p) => [p, { start, name: 'x', ppid: 1 }]) : []);
  } });
  const old = [{ pid: 7, procStart: '111' }];
  assert.equal((await lv.check(old)).get('7:111').alive, false);
  fail = true;
  now = 200_000;
  assert.deepEqual([(await lv.check(old)).get('7:111').alive, calls], [false, 1]);
  // 같은 pid 로 새 세션이 떴다 (목록 파일의 시작 시각이 다르다) → 묻는다
  fail = false;
  assert.deepEqual([(await lv.check([{ pid: 7, procStart: '999' }])).get('7:999').alive, calls], [true, 2]);
  there = false;
  await lv.check(old);
  assert.equal(lv.gone.size, 0, '프로세스가 없으면 잊는다');
  // 답에 없는 것(그새 끝남 · 못 읽음)은 기억하지 않는다
  there = true;
  start = null;
  await lv.check(old);
  await lv.check(old);
  assert.equal(calls, 4);
});

test('생존 확인: 같은 pid 를 시작 시각이 다른 둘로 물으면 따로 답한다 — 어느 쪽을 먼저 넘겨도 · 한 번 물은 뒤에는 둘 다 다시 묻지 않는다 (FINDINGS 10.80)', async () => {
  const old = { pid: 100, procStart: '111' }; // 끝난 세션의 목록 파일
  const shell = { pid: 100, procStart: '222' }; // 지금 그 pid 를 쓰는 다른 탭의 셸
  for (const list of [[old, shell], [shell, old]]) {
    let calls = 0;
    let fail = false;
    const lv = new Liveness({ now: () => 0, exists: () => true, query: async () => {
      calls++;
      if (fail) throw new Error('timeout');
      return new Map([[100, { start: '222', name: 'pwsh', ppid: 9 }]]);
    } });
    for (let i = 0; i < 3; i++) {
      const r = await lv.check(list);
      assert.deepEqual([r.get(liveKey(old)).alive, r.get(liveKey(shell)).alive, r.get(liveKey(shell)).ppid], [false, true, 9]);
      fail = true; // 그 뒤로 못 물어도 같다
    }
    assert.equal(calls, 1);
  }
  // 앞서 살아 있다고 본 세션이 끝나고 그 pid 를 셸이 받았다 → 셸을 확인하면 앞의 기억을 버린다
  let start = '111';
  const lv = new Liveness({ now: () => 0, exists: () => true, query: async () => new Map([[100, { start, name: 'x', ppid: 9 }]]) });
  assert.equal((await lv.check([old])).get('100:111').alive, true);
  start = '222';
  await lv.check([old, shell]);
  assert.equal((await lv.check([old, shell])).get('100:111').alive, false);
});

test('생존 확인 캐시: ttl 이 지난 항목은 지운다 — 다시 넘어오지 않는 pid 가 쌓이지 않게 · 안 넘어온 것만으로는 지우지 않는다 (2026-12-02 리뷰)', async () => {
  let now = 0;
  const actual = new Map([
    [1, { start: '111', name: 'claude', ppid: 9 }],
    [2, { start: '222', name: 'node', ppid: 9 }],
  ]);
  const lv = new Liveness({ now: () => now, ttlMs: 60_000, exists: () => true, query: async (pids) => new Map(pids.map((p) => [p, actual.get(p)])) });
  await lv.check([{ pid: 1, procStart: '111' }]);
  now = 30_000;
  await lv.check([{ pid: 2, procStart: '222' }]);
  assert.deepEqual([...lv.cache.keys()].sort(), [1, 2], 'ttl 안이면 이번에 안 넘어왔어도 둔다');
  now = 70_000;
  await lv.check([{ pid: 2, procStart: '222' }]);
  assert.deepEqual([...lv.cache.keys()], [2], '끝난 세션의 pid (1) 는 ttl 뒤 지운다');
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
  const live = new Map(entries.map((e) => [liveKey(e), { alive: true, verified: true }]));
  const { bySlot, others, warnings } = matchSlots(slots, entries, live, ws);
  assert.equal(bySlot.get('a').pid, 1);
  assert.equal(bySlot.has('b'), false);
  assert.equal(bySlot.get('c').pid, 4);
  assert.deepEqual(warnings.map((w) => w.slot), ['c']);
  // 프로세스를 못 물은 점검: 지난 목록 파일도 살아 있는 것으로 온다 → 확인한 것만 센다 (FINDINGS 10.80)
  live.set(liveKey(entries[2]), { alive: true, verified: false });
  assert.deepEqual(matchSlots(slots, entries, live, ws).warnings, []);
  assert.deepEqual(others.map((e) => e.pid).sort(), [2, 5]);
});

test('세션 목록 폴더 지켜보기: 바뀌면 알린다 (몰려 와도 한 번) · 못 지켜보면 조금 뒤 다시 건다 · 그만두면 조용하다', async (t) => {
  const { watchSessions } = require('../src/claude/registry.js');
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  // 진짜 폴더: 파일을 쓰면 알림이 온다 — OS 의 알림은 늦게 올 수 있다 (부하 · 백신 검사) → 올 때까지 기다리고(넉넉한 상한) · 몰림은 넉넉한 debounce 로
  const until = async (ok, what, ms = 10_000) => {
    for (const t0 = Date.now(); !ok(); await wait(20)) if (Date.now() - t0 > ms) assert.fail(`${what}: ${ms}ms 안에 안 옴`);
  };
  const DEBOUNCE = 300;
  const home = fakeHome(t);
  fs.mkdirSync(path.join(home, 'sessions'), { recursive: true });
  let n = 0;
  const stop = watchSessions(home, () => n++, { debounceMs: DEBOUNCE });
  await wait(50);
  for (let i = 0; i < 3; i++) fs.writeFileSync(path.join(home, 'sessions', '11.json'), JSON.stringify({ i }));
  await until(() => n >= 1, '바뀜 알림');
  await wait(DEBOUNCE * 2);
  assert.equal(n, 1, '몰려 온 변화는 한 번으로');
  fs.rmSync(path.join(home, 'sessions', '11.json'));
  await until(() => n >= 2, '없어짐 알림');
  stop();
  fs.writeFileSync(path.join(home, 'sessions', '12.json'), '{}');
  await wait(DEBOUNCE * 2);
  assert.equal(n, 2, '그만둔 뒤에는 알리지 않는다');

  // 가짜 watch: 처음엔 못 건다(폴더 없음) → 다시 건다 → 오류가 나면 또 다시 건다
  const made = [];
  let failFirst = true;
  const fake = (dir, opts, onEvent) => {
    if (failFirst) {
      failFirst = false;
      throw Object.assign(new Error('x'), { code: 'ENOENT' });
    }
    const w = { dir, onEvent, closed: false, handlers: {}, on: (ev, fn) => (w.handlers[ev] = fn), close: () => (w.closed = true) };
    made.push(w);
    return w;
  };
  let m = 0;
  const stop2 = watchSessions('C:\\h', () => m++, { debounceMs: 10, retryMs: 20, watch: fake });
  assert.equal(made.length, 0);
  await wait(60);
  assert.equal(made.length, 1, '조금 뒤 다시 걸었다');
  assert.equal(made[0].dir, path.join('C:\\h', 'sessions'));
  made[0].onEvent('change', '1.json');
  await wait(40);
  assert.equal(m, 1);
  made[0].handlers.error(new Error('gone'));
  assert.equal(made[0].closed, true);
  await wait(60);
  assert.equal(made.length, 2, '오류 뒤에도 다시 건다');
  stop2();
  assert.equal(made[1].closed, true);
});
