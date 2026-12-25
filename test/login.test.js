'use strict';
/* 로그인 만료 (사용자 요청 2026-11-28 · SPEC 14.2 · FINDINGS 10.37): claude auth status 읽기 · 알릴 단계 · 로그 한 번 · 다시 확인할 때 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { parseAuth, authStatus } = require('../src/claude/auth.js');
const { authError } = require('../src/engine/login.js');
const { buildConfig } = require('../src/config.js');
const { makeMonitor } = require('./kit.js');

const DAY = 86_400_000;
const T0 = Date.parse('2026-11-28T00:00:00Z');
// claude auth status --json 의 모양 (2.1.332 · 값은 지어낸 것)
const SAMPLE = { loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty', email: 'someone@example.com', orgId: 'org-x', orgName: 'x', subscriptionType: 'pro', loginExpiresAt: '2026-12-03T11:06:12.643Z' };

test('parseAuth: 로그인했는지 · 끝나는 시각만 꺼낸다 (메일 · 조직은 버린다) · 형식이 다르면 null', () => {
  assert.deepEqual(parseAuth(JSON.stringify(SAMPLE)), { loggedIn: true, expiresAt: Date.parse('2026-12-03T11:06:12.643Z') });
  assert.deepEqual(parseAuth(JSON.stringify({ loggedIn: false })), { loggedIn: false, expiresAt: null });
  assert.deepEqual(parseAuth(JSON.stringify({ loggedIn: true, loginExpiresAt: 'soon' })), { loggedIn: true, expiresAt: null });
  assert.equal(parseAuth('Logged in as …'), null);
  assert.equal(parseAuth(JSON.stringify({ authMethod: 'x' })), null);
});

test('authStatus: data/probe 에서 · 세션 환경 변수 없이 · 로그아웃(끝 코드 1)이어도 출력을 읽는다', async () => {
  const cfg = buildConfig({ claudePath: 'C:\\x\\claude.exe', dataDir: 'C:\\d' });
  const seen = [];
  const prev = process.env.CLAUDECODE;
  process.env.CLAUDECODE = '1';
  try {
    const run = (exe, args, opts, cb) => {
      seen.push({ exe, args, cwd: opts.cwd, env: opts.env });
      cb(Object.assign(new Error('exit 1'), { code: 1 }), JSON.stringify({ loggedIn: false }));
    };
    assert.deepEqual(await authStatus(cfg, { run }), { loggedIn: false, expiresAt: null });
  } finally {
    if (prev === undefined) delete process.env.CLAUDECODE;
    else process.env.CLAUDECODE = prev;
  }
  assert.equal(seen[0].exe, 'C:\\x\\claude.exe');
  assert.deepEqual(seen[0].args, ['auth', 'status', '--json']);
  assert.equal(seen[0].cwd, path.join('C:\\d', 'probe'));
  assert.equal(seen[0].env.CLAUDECODE, undefined);
  await assert.rejects(authStatus(cfg, { run: (e, a, o, cb) => cb(Object.assign(new Error('t'), { killed: true }), '') }), { code: 'timeout' });
  await assert.rejects(authStatus(cfg, { run: (e, a, o, cb) => cb(null, 'not json') }), { code: 'format' });
});

test('claudePath 가 .cmd 면 부르지 않고 까닭(NOT_EXE)을 낸다 — 로그인 · Fable 확인 · 버전 · 업데이트 (셸 없이는 EINVAL · 2026-12-02 리뷰)', async (t) => {
  const { probeFable } = require('../src/claude/probe.js');
  const { installedVersion, runUpdate } = require('../src/claude/releases.js');
  const { tmp } = require('./helpers.js');
  // 설정 검사가 먼저 막지만 (test/config.test.js) 부르는 자리에서도 막는다 — 검사를 거치지 않은 값으로
  const cfg = { ...buildConfig({ dataDir: tmp(t, 'csm-exe-'), dryRun: false }), claudePath: 'C:\\nowhere\\npm\\claude.cmd' };
  await assert.rejects(authStatus(cfg), { code: 'NOT_EXE' });
  assert.deepEqual((({ result, detail }) => ({ result, detail }))(await probeFable(cfg)), { result: 'unknown', detail: 'NOT_EXE' });
  await assert.rejects(installedVersion(cfg), { code: 'NOT_EXE' });
  assert.deepEqual(await runUpdate(cfg), { ok: false, code: 'NOT_EXE', locked: false, upToDate: false });
  const bat = { ...cfg, claudePath: 'C:\\nowhere\\claude.BAT' };
  await assert.rejects(authStatus(bat), { code: 'NOT_EXE' });
});

/** 가짜 claude auth status — 값을 바꿔 가며 */
function fakeAuth() {
  const f = { value: { loggedIn: true, expiresAt: T0 + 30 * DAY }, fail: null, calls: 0 };
  f.fn = async () => {
    f.calls++;
    if (f.fail) throw Object.assign(new Error('x'), { code: f.fail });
    return { ...f.value };
  };
  return f;
}
const loginEvents = (events) => events.read({ limit: 50 }).filter((e) => /로그인|로그아웃/.test(e.action));

test('끝나기 7일 전부터 알린다 · 같은 시각은 한 번만 · 다시 로그인하면 갱신 · 로그아웃', async (t) => {
  const f = fakeAuth();
  const { mon, events, setNow } = makeMonitor(t, { now: T0, auth: f.fn });
  await mon.login.check();
  assert.equal(mon.login.view().level, null, '30일 남음');
  assert.deepEqual(loginEvents(events), []);

  f.value = { loggedIn: true, expiresAt: T0 + 5 * DAY + 11 * 3_600_000 };
  await mon.login.check();
  assert.equal(mon.login.view().level, 'soon');
  let ev = loginEvents(events);
  assert.equal(ev.length, 1);
  assert.equal(ev[0].action, '로그인 만료 예정');
  assert.equal(ev[0].level, 'warn');
  assert.match(ev[0].text, /^2026-12-03 \(목\) 20:00 · claude auth login$/);
  await mon.login.check();
  assert.equal(loginEvents(events).length, 1, '같은 끝나는 시각 · 같은 단계는 한 번');
  assert.equal(mon.state.loginWarned, `soon:${f.value.expiresAt}`, '상태에 남긴다 (데몬을 다시 띄워도 되풀이하지 않게)');

  setNow(T0 + 6 * DAY);
  await mon.login.check();
  ev = loginEvents(events);
  assert.equal(ev[0].action, '로그인 끝남');
  assert.equal(mon.login.view().level, 'expired');

  f.value = { loggedIn: true, expiresAt: T0 + 40 * DAY };
  await mon.login.check();
  ev = loginEvents(events);
  assert.equal(ev[0].action, '로그인 갱신');
  assert.equal(ev[0].level, 'info');
  assert.equal(mon.login.view().level, null);
  assert.equal(mon.state.loginWarned, null);

  f.value = { loggedIn: false, expiresAt: null };
  await mon.login.check();
  assert.equal(loginEvents(events)[0].action, '로그아웃됨');
  assert.equal(mon.login.view().level, 'out');
});

test('확인 실패는 화면에 · 알던 값은 그대로 · 기능이 없으면(시험 기본) view 는 null', async (t) => {
  const f = fakeAuth();
  f.value = { loggedIn: true, expiresAt: T0 + 2 * DAY };
  const { mon } = makeMonitor(t, { now: T0, auth: f.fn });
  await mon.login.check();
  f.fail = 'timeout';
  const v = await mon.login.check();
  assert.equal(v.error, '확인 실패 · timeout');
  assert.equal(v.level, 'soon', '알던 끝나는 시각으로 계속 알린다');
  const { mon: off } = makeMonitor(t, { now: T0 });
  assert.equal(off.login.view(), null);
  assert.equal(off.login.due(T0), false);
});

test('확인할 때: 처음 · 한 시간마다 · 기록에 인증 오류가 보이면 5분 뒤 · 화면의 확인 단추(업데이트 확인과 같이)', async (t) => {
  const f = fakeAuth();
  const { mon } = makeMonitor(t, { now: T0, auth: f.fn });
  assert.equal(mon.login.due(T0), true, '처음');
  await mon.login.check();
  assert.equal(mon.login.due(T0 + 59 * 60_000), false);
  assert.equal(mon.login.due(T0 + 60 * 60_000), true, '한 시간');
  mon.login.soon(T0 + 60_000);
  assert.equal(mon.login.due(T0 + 4 * 60_000), false, '지난 확인에서 5분까지는 기다린다');
  assert.equal(mon.login.due(T0 + 5 * 60_000), true);
  const n = f.calls;
  await mon.checkUpdates();
  assert.equal(f.calls, n + 1, '설정 화면의 확인 단추');
  assert.equal(mon.login.due(T0 + 5 * 60_000), false, '확인하면 「곧」은 지운다');
});

test('다시 로그인하면(로그인 파일이 바뀌면) 한 시간을 기다리지 않고 확인한다 · 쓰는 중에는 기다린다 (2026-12-25)', async (t) => {
  const f = fakeAuth();
  f.value = { loggedIn: true, expiresAt: T0 + 2 * DAY };
  const { mon, events } = makeMonitor(t, { now: T0, auth: f.fn });
  const file = path.join(mon.cfg.claudeHome, '.credentials.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, 'a');
  await mon.login.check();
  assert.equal(mon.login.view().level, 'soon');
  assert.equal(mon.login.due(T0 + 1000), false, '그대로면 묻지 않는다');
  assert.equal(mon.login.due(T0 + 2000), false);

  fs.writeFileSync(file, 'ab');
  assert.equal(mon.login.due(T0 + 3000), false, '바뀐 것을 처음 봄 — 아직 쓰는 중일 수 있다');
  fs.writeFileSync(file, 'abc');
  assert.equal(mon.login.due(T0 + 4000), false, '또 바뀌었다');
  assert.equal(mon.login.due(T0 + 5000), true, '두 번 이어 같다');

  f.value = { loggedIn: true, expiresAt: T0 + 29 * DAY };
  await mon.login.check();
  assert.equal(mon.login.view().level, null, '볼 일이 사라진다');
  assert.equal(loginEvents(events)[0].action, '로그인 갱신');
  assert.equal(mon.login.due(T0 + 6000), false, '확인한 파일은 다시 묻지 않는다');
  assert.equal(mon.login.due(T0 + 7000), false);

  fs.rmSync(file); // 로그아웃
  assert.equal(mon.login.due(T0 + 8000), false);
  assert.equal(mon.login.due(T0 + 9000), true, '파일이 없어져도 확인한다');
});

test('기록의 인증 오류 모양 (본 적 없는 형식 — 다시 확인만 한다): 401 · oauth · authentication', () => {
  assert.equal(authError({ k: 'err', error: 'authentication_failed', apiError: null }), true);
  assert.equal(authError({ k: 'err', error: null, apiError: 'oauth_token_revoked' }), true);
  assert.equal(authError({ k: 'err', error: 'invalid_request', apiError: '401' }), true);
  assert.equal(authError({ k: 'err', error: 'overloaded_error', apiError: null }), false);
  assert.equal(authError({ k: 'limit', error: 'rate_limit' }), false);
});

test('화면 묶음(status)에 login · 점검이 처음 확인을 시작한다', async (t) => {
  const f = fakeAuth();
  f.value = { loggedIn: true, expiresAt: T0 + 3 * DAY };
  const { mon } = makeMonitor(t, { now: T0, auth: f.fn });
  await mon.tick();
  await new Promise((r) => setImmediate(r));
  assert.equal(f.calls, 1);
  await mon.tick();
  assert.equal(mon.snap.login.level, 'soon');
  assert.equal(mon.snap.login.expiresAt, T0 + 3 * DAY);
  assert.equal(f.calls, 1, '한 시간 안에는 다시 묻지 않는다');
});
