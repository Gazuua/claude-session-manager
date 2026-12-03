'use strict';
/* Claude Code 업데이트 (사용자 요청 2026-11-12 · SPEC 14.3 · FINDINGS 10.24) — 네트워크 · claude 실행은 가짜로 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { cmpVer, fetchLatest, installedVersion, runUpdate, updateChannel, RELEASES } = require('../src/claude/releases.js');
const { buildConfig } = require('../src/config.js');
const { fakeHome, tmp } = require('./helpers.js');
const { makeMonitor } = require('./kit.js');

test('버전 비교 · 최신 버전은 숫자 세 마디만', async () => {
  assert.ok(cmpVer('2.1.330', '2.1.322') > 0);
  assert.ok(cmpVer('2.1.322', '2.2.0') < 0);
  assert.equal(cmpVer('2.1.322', '2.1.322'), 0);
  let asked = null;
  assert.equal(await fetchLatest('latest', { get: async (u) => ((asked = u), '2.1.330\n') }), '2.1.330');
  assert.equal(asked, `${RELEASES}/latest`);
  await assert.rejects(fetchLatest('latest', { get: async () => '<html>' }), (e) => e.code === 'format');
  await assert.rejects(fetchLatest('../x', { get: async () => '2.1.1' }), (e) => e.code === 'channel');
});

test('설치 버전 · update 결과 읽기 (data/probe 에서 · 세션 환경 변수 없이)', async (t) => {
  const cfg = buildConfig({ dataDir: tmp(t, 'csm-up-') });
  let seen = null;
  const run = (out, err = null) => (exe, args, opts, cb) => {
    seen = { exe, args, opts };
    cb(err, out, '');
  };
  assert.equal(await installedVersion(cfg, { run: run('2.1.322 (Claude Code)\n') }), '2.1.322');
  assert.deepEqual(seen.args, ['--version']);
  assert.equal(seen.opts.cwd, path.join(cfg.dataDir, 'probe'));
  assert.ok(!Object.keys(seen.opts.env).some((k) => /^CLAUDECODE$|^CLAUDE_CODE_SESSION_ID$/.test(k)), '세션 환경 변수를 넘기지 않는다');
  await assert.rejects(installedVersion(cfg, { run: run('oops') }), (e) => e.code === 'format');
  // 실제로 본 출력 (2026-11-12 · 이미 최신)
  assert.deepEqual(await runUpdate(cfg, { run: run('Current version: 2.1.322\nChecking for updates to latest version...\nClaude Code is up to date (2.1.322)\n') }), {
    ok: true,
    code: 0,
    locked: false,
    upToDate: true,
  });
  const locked = await runUpdate(cfg, { run: run('Failed to install new version of claude (running executable is locked): EBUSY', Object.assign(new Error('x'), { code: 1 })) });
  assert.deepEqual([locked.ok, locked.locked], [false, true]);
});

test('업데이트 채널: settings.json 의 autoUpdatesChannel (읽기만 · 없거나 이상하면 latest)', (t) => {
  const home = fakeHome(t);
  assert.equal(updateChannel(home), 'latest');
  fs.writeFileSync(path.join(home, 'settings.json'), JSON.stringify({ autoUpdatesChannel: 'stable', model: 'opus' }));
  assert.equal(updateChannel(home), 'stable');
  fs.writeFileSync(path.join(home, 'settings.json'), JSON.stringify({ autoUpdatesChannel: '../../x' }));
  assert.equal(updateChannel(home), 'latest');
});

function world(t, { dryRun = false, updater = null } = {}) {
  const w = makeMonitor(t, { config: { dryRun }, updater });
  return { mon: w.mon, events: w.events, setNow: w.setNow };
}

function fakeUpdater({ latest = '2.1.330', installed = '2.1.322', after = '2.1.330', update = { ok: true, code: 0, locked: false, upToDate: false } } = {}) {
  const calls = [];
  let inst = installed;
  return {
    calls,
    updateChannel: () => 'latest',
    fetchLatest: async (ch) => (calls.push(['latest', ch]), latest),
    installedVersion: async () => (calls.push(['installed']), inst),
    runUpdate: async () => {
      calls.push(['update']);
      if (update.ok || update.upToDate) inst = after;
      return update;
    },
  };
}

const actions = (ev) =>
  ev
    .read({ limit: 50 })
    .reverse()
    .map((e) => [e.action, e.text]);

test('모니터: 확인 → 새 버전이 처음 보일 때만 로그 · 업데이트 → 다시 읽은 설치 버전으로 판단', async (t) => {
  const up = fakeUpdater();
  const w = world(t, { updater: up });
  await w.mon.checkUpdates();
  await w.mon.checkUpdates();
  assert.deepEqual(w.mon.updates.state.installed, '2.1.322');
  assert.deepEqual(w.mon.updates.state.latest, '2.1.330');
  assert.deepEqual(actions(w.events), [['업데이트 있음', '2.1.322 → 2.1.330']], '같은 새 버전은 한 번만');
  assert.deepEqual(await w.mon.installUpdate(), { ok: true, from: '2.1.322', to: '2.1.330' });
  assert.equal(w.mon.updates.state.installed, '2.1.330');
  assert.deepEqual(actions(w.events).at(-1), ['업데이트', '2.1.322 → 2.1.330']);
});

test('모니터: 이미 최신 · exe 잠김 실패 · dry-run', async (t) => {
  const a = world(t, { updater: fakeUpdater({ latest: '2.1.322', after: '2.1.322', update: { ok: true, code: 0, locked: false, upToDate: true } }) });
  await a.mon.checkUpdates();
  assert.deepEqual(await a.mon.installUpdate(), { ok: true, upToDate: true });
  const b = world(t, { updater: fakeUpdater({ update: { ok: false, code: 1, locked: true, upToDate: false } }) });
  await b.mon.checkUpdates();
  assert.deepEqual(await b.mon.installUpdate(), { ok: false, status: 500, error: 'locked' });
  assert.deepEqual(actions(b.events).at(-1), ['업데이트 실패', 'claude.exe 잠김 · 세션이 쓰는 중']);
  const c = world(t, { dryRun: true, updater: fakeUpdater() });
  await c.mon.checkUpdates();
  assert.deepEqual(await c.mon.installUpdate(), { ok: true, dryRun: true });
  assert.ok(!c.mon.updates.fns.calls.some((x) => x[0] === 'update'), 'dry-run 은 claude update 를 부르지 않는다');
});

test('모니터: 설치 버전보다 낮은 래퍼 세션만 재시작 (쉴 때부터 · 이유 Claude Code 업데이트)', async (t) => {
  const w = world(t, { updater: fakeUpdater() });
  await w.mon.checkUpdates();
  w.mon.updates.state.installed = '2.1.330';
  w.mon.snap = {
    slots: [
      { id: 'a', title: 'a', running: true, wrapper: true, version: '2.1.322' },
      { id: 'b', title: 'b', running: true, wrapper: true, version: '2.1.330' },
      { id: 'c', title: 'c', running: true, wrapper: false, version: '2.1.300' },
    ],
  };
  const jobs = [];
  w.mon.restarter.enqueue = (j) => jobs.push(j);
  assert.deepEqual(w.mon.restartOutdated(), { ok: true, queued: ['a'] });
  assert.deepEqual(jobs, [{ slot: 'a', reason: 'Claude Code 업데이트', bySetting: true, restart: true, when: 'idle', user: true }], '이어서 진행 메시지는 설정대로 (SPEC 9)');
  w.mon.snap.slots[0].version = '2.1.330';
  assert.equal(w.mon.restartOutdated().error, 'none');
});

test('업데이트 기능은 데몬이 넘겨줄 때만 (테스트 · 다른 쓰임에서 네트워크 · claude 실행 없음)', async (t) => {
  const w = world(t);
  assert.equal(w.mon.updates.fns, null);
  const snap = await w.mon.tick();
  assert.equal(snap.updates, null);
  assert.equal((await w.mon.installUpdate()).status, 503);
});
