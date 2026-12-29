'use strict';
/* API (SPEC 14.4 · 14.6 · 15 · 수용 기준 A6 · A14): CSRF · confirm · 값 검사 */
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { buildConfig } = require('../src/config.js');
const { createServer } = require('../src/server/http.js');
const { makeApi } = require('../src/server/api.js');

// PORT 는 설정 · Host 머리의 이름표뿐 — 서버는 빈 포트(listen 0)에 연다 (다른 시험 파일 · 다른 작업 폴더의 시험과 겹치지 않게 · 2026-12-02)
const PORT = 18790;
const HOSTS = [`127.0.0.1:${PORT}`];
let port = 0; // 지금 시험의 서버가 실제로 연 포트 (시험은 파일 안에서 하나씩 돈다)
async function open(t, server) {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  port = server.address().port;
  t.after(() => new Promise((r) => server.close(r)));
}

function fakeMonitor() {
  const calls = [];
  const rec =
    (name, ret = { ok: true }) =>
    (...a) => {
      calls.push([name, ...a]);
      return ret;
    };
  return {
    calls,
    snap: { slots: [{ id: 'a', busy: true }] },
    state: { autoSwitch: true },
    wouldCut: async (id) => id === 'a', // 작업 중인 세션 (지금 적용이 끊는다)
    viewById: (id) => ({ id, busy: id === 'a' }),
    updateSlotSettings: rec('settings'),
    requestRestart: rec('restart'),
    removeSlot: rec('remove'),
    slotOn: rec('on'),
    slotOff: rec('off'),
    slotsOn: rec('on-all', { ok: true, done: ['a'], failed: [] }),
    slotsOff: rec('off-all', { ok: true, done: ['a'], failed: [] }),
    restartAll: rec('restart-all', { ok: true, queued: ['a'], waiting: [] }),
    addSlot: rec('add', { ok: true, id: 'x' }),
    arrangeTabs: rec('arrange'),
    reorderSlots: rec('order', { ok: true, changed: true }),
    setResumeOnBoot: rec('boot'),
    setResumeOnRestart: (v) => {
      calls.push(['rsr', v]);
      return ['all', 'cut', 'none'].includes(v) ? { ok: true, changed: true } : { ok: false, status: 400, error: 'resumeOnRestart' }; // 값은 감시가 본다
    },
    launchMissing: rec('missing', { launched: [] }),
    killShell: rec('shell-kill'),
    mode: { manual: rec('mode', { ok: true }), setAutoSwitch: rec('auto'), setFallback: rec('fallback', { ok: true, changed: true }) },
  };
}

function call(path, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const h = { host: `127.0.0.1:${PORT}`, origin: `http://127.0.0.1:${PORT}`, 'content-type': 'application/json', 'x-csm-request': '1', ...headers };
    for (const k of Object.keys(h)) if (h[k] === undefined) delete h[k];
    const r = http.request({ host: '127.0.0.1', port, path, method: 'POST', headers: h }, (res) => {
      let s = '';
      res.on('data', (d) => (s += d));
      res.on('end', () => resolve({ status: res.statusCode, body: s ? JSON.parse(s) : null }));
    });
    r.on('error', reject);
    r.end(data);
  });
}

async function withServer(t, extra = {}) {
  const cfg = buildConfig({ port: PORT, allowedHosts: HOSTS, allowLocalUi: true, dryRun: true, ...extra });
  const mon = fakeMonitor();
  const server = createServer({ cfg, api: makeApi({ cfg, monitor: mon, events: { read: () => [] }, getSlots: () => [], token: 'x'.repeat(64) }) });
  await open(t, server);
  return mon;
}

test('CSRF: 사용자 정의 헤더 · JSON · 같은 Origin 이 없으면 거부 (A6)', async (t) => {
  const mon = await withServer(t);
  assert.equal((await call('/api/auto-switch', { enabled: false }, { 'x-csm-request': undefined })).status, 403);
  assert.equal((await call('/api/auto-switch', { enabled: false }, { origin: 'http://evil.example' })).status, 403);
  assert.equal((await call('/api/auto-switch', { enabled: false }, { origin: undefined })).status, 403);
  assert.equal((await call('/api/auto-switch', { enabled: false }, { 'content-type': 'text/plain' })).status, 403);
  assert.equal(mon.calls.length, 0);
  assert.equal((await call('/api/auto-switch', { enabled: false })).status, 200);
  assert.deepEqual(mon.calls[0], ['auto', false]);
});

test('confirm: true 가 없으면 되돌리기 어려운 동작을 거부한다 (428 · A14)', async (t) => {
  const mon = await withServer(t, { compactEnabled: true });
  for (const [p, b] of [
    ['/api/mode', { target: 'opus' }],
    ['/api/slots/a/restart', {}],
    ['/api/slots/a/compact', { when: 'idle' }],
    ['/api/slots/a/remove', { stopSession: false }],
    ['/api/slots/a/settings', { model: 'sonnet', apply: 'now' }], // 작업 중 + 지금
  ])
    assert.equal((await call(p, b)).status, 428, p);
  assert.equal(mon.calls.length, 0);
  assert.equal((await call('/api/mode', { target: 'opus', confirm: true })).status, 200);
  assert.equal((await call('/api/slots/a/restart', { confirm: true, now: true })).status, 200);
  assert.deepEqual(mon.calls.at(-1), ['restart', 'a', { now: true }]);
  assert.equal((await call('/api/slots/a/settings', { model: 'sonnet', apply: 'now', confirm: true })).status, 200);
  // confirm 없이 되는 것: 쉴 때 적용 · 작업 중이 아닌 슬롯의 지금 적용 · 자동 전환 · 재부팅 후 이어서 진행 · 폴더 추가 · 빠진 세션 띄우기
  assert.equal((await call('/api/slots/a/settings', { effort: 'high', apply: 'idle' })).status, 200);
  assert.equal((await call('/api/slots/b/settings', { effort: 'high', apply: 'now' })).status, 200);
  assert.equal((await call('/api/settings', { resumePromptOnBoot: true })).status, 200);
  assert.equal((await call('/api/slots', { dir: 'statusline' })).status, 200);
  assert.equal(mon.calls.at(-1)[1].newConversation, false, '주지 않으면 지난 대화를 잇는다');
  assert.equal((await call('/api/slots', { dir: 'statusline', newConversation: true })).status, 200);
  assert.equal(mon.calls.at(-1)[1].newConversation, true);
  assert.equal((await call('/api/launch-missing', {})).status, 200);
});

test('값 검사: 정해진 목록 밖은 거부 · 압축은 꺼져 있으면 없는 것처럼', async (t) => {
  const mon = await withServer(t);
  assert.equal((await call('/api/slots/a/settings', { model: 'gpt' })).status, 400);
  assert.equal((await call('/api/slots/a/settings', { effort: 'ultra' })).status, 400);
  assert.equal((await call('/api/slots/a/settings', { autocompact: { enabled: true, window: '300k' } })).status, 400);
  assert.equal((await call('/api/slots/a/settings', { apply: 'later' })).status, 400);
  assert.equal((await call('/api/slots/a/settings', { ultracode: 1 })).status, 400);
  for (const target of ['auto', 'haiku', 'gpt', '', 7, null]) assert.equal((await call('/api/mode', { target, confirm: true })).status, 400, `모드 ${target}`);
  assert.equal((await call('/api/settings', { fallbackModel: 5 })).status, 400);
  assert.equal((await call('/api/slots', { dir: 'x', title: 'bad title!' })).status, 400);
  assert.equal((await call('/api/slots', { dir: 'x', newConversation: 'yes' })).status, 400);
  assert.equal((await call('/api/slots/a/compact', { confirm: true })).status, 404, 'compactEnabled 꺼짐');
  assert.equal((await call('/api/slots/compact', { confirm: true })).status, 404, '전체 압축도');
  assert.equal((await call('/api/slots/a/zap', { confirm: true })).status, 404);
  assert.equal((await call('/api/slots/..%2F..%2Fx/restart', { confirm: true })).status, 404);
  assert.equal(mon.calls.length, 0);
});

test('데몬 설정: 이어서 진행은 confirm 없이 · 모르는 값 · 글자가 아닌 값은 400 · 재부팅 후 이어서 진행은 전처럼', async (t) => {
  const mon = await withServer(t);
  assert.equal((await call('/api/settings', { resumeOnRestart: 'cut' })).status, 200);
  assert.deepEqual(mon.calls.at(-1), ['rsr', 'cut']);
  const r = await call('/api/settings', { resumeOnRestart: 'sometimes' });
  assert.deepEqual([r.status, r.body.error], [400, 'resumeOnRestart']);
  assert.equal((await call('/api/settings', { resumeOnRestart: 1 })).status, 400);
  assert.equal(mon.calls.length, 2, '글자가 아닌 값은 감시까지 가지 않는다');
  assert.equal((await call('/api/settings', { resumePromptOnBoot: false })).status, 200);
  assert.deepEqual(mon.calls.at(-1), ['boot', false]);
  assert.equal((await call('/api/settings', {})).status, 400);
  assert.equal((await call('/api/settings', { resumeOnRestart: 'none' }, { origin: 'http://evil.example' })).status, 403);
});

test('셸 종료: pid · 시작 시각을 검사하고 · confirm 없으면 428', async (t) => {
  const mon = await withServer(t);
  assert.equal((await call('/api/slots/a/shell-kill', { pid: 'x', start: '134389114587952048', confirm: true })).status, 400);
  assert.equal((await call('/api/slots/a/shell-kill', { pid: 1234, start: '1; rm', confirm: true })).status, 400);
  assert.equal((await call('/api/slots/a/shell-kill', { pid: 1234, start: '134389114587952048' })).status, 428);
  assert.equal(mon.calls.length, 0);
  assert.equal((await call('/api/slots/a/shell-kill', { pid: 1234, start: '134389114587952048', confirm: true })).status, 200);
  assert.deepEqual(mon.calls.at(-1), ['shell-kill', 'a', { pid: 1234, start: '134389114587952048' }]);
});

test('업데이트: 확인은 바로 · 설치 · 재시작은 confirm 없으면 428', async (t) => {
  const mon = await withServer(t);
  mon.checkUpdates = async () => ({ installed: '2.1.322', latest: '2.1.330' });
  mon.startUpdate = () => ({ ok: true, started: true });
  mon.restartOutdated = () => ({ ok: true, queued: ['a'] });
  assert.equal((await call('/api/updates', { action: 'check' })).status, 200);
  assert.equal((await call('/api/updates', { action: 'install' })).status, 428);
  assert.equal((await call('/api/updates', { action: 'restart' })).status, 428);
  assert.equal((await call('/api/updates', { action: 'rm -rf' })).status, 400);
  assert.equal((await call('/api/updates', { action: 'install', confirm: true })).status, 200);
  assert.deepEqual((await call('/api/updates', { action: 'restart', confirm: true })).body, { ok: true, queued: ['a'] });
});

test('세션 명령: 재개 · 마치고 중단은 바로 · 즉시 중단은 confirm · 전체는 언제나 confirm', async (t) => {
  const mon = await withServer(t);
  const got = [];
  mon.sendCommand = async (id, cmd) => (got.push([id, cmd]), { ok: true });
  mon.sendCommandAll = async (cmd) => (got.push(['*', cmd]), { ok: true, done: ['a'], failed: [] });
  assert.equal((await call('/api/slots/a/command', { cmd: 'resume' })).status, 200);
  assert.equal((await call('/api/slots/a/command', { cmd: 'finish' })).status, 200);
  assert.equal((await call('/api/slots/a/command', { cmd: 'stop' })).status, 428);
  assert.equal((await call('/api/slots/a/command', { cmd: 'stop', confirm: true })).status, 200);
  assert.equal((await call('/api/slots/a/command', { cmd: 'type anything' })).status, 400, '정해진 명령만');
  assert.equal((await call('/api/command', { cmd: 'resume' })).status, 428);
  assert.equal((await call('/api/command', { cmd: 'finish', confirm: true })).status, 200);
  assert.deepEqual(got, [
    ['a', 'resume'],
    ['a', 'finish'],
    ['a', 'stop'],
    ['*', 'finish'],
  ]);
});

test('옛 「전체 모델」 경로(/api/slots/model)는 없다 — 전체 설정(/api/slots/settings) 하나로 · 슬롯 id 「model」의 설정은 그대로 (2026-12-02)', async (t) => {
  const mon = await withServer(t);
  const got = [];
  mon.updateAllSettings = (o) => (got.push(o), { ok: true, changed: ['a'] });
  assert.equal((await call('/api/slots/model', { model: 'fable', confirm: true })).status, 404);
  assert.deepEqual(got, [], '감시까지 가지 않는다');
  assert.equal((await call('/api/slots/model/settings', { model: 'opus' })).status, 200, '슬롯 하나의 설정은 그대로');
  assert.deepEqual(mon.calls.at(-1).slice(0, 2), ['settings', 'model']);
});

test('켜기 · 끄기 (SPEC 12.4): 켜기는 바로 · 새 대화로 켜기와 끄기는 confirm 필요 · 값 검사', async (t) => {
  const mon = await withServer(t);
  assert.equal((await call('/api/slots/a/on', {})).status, 200, '켜기는 되돌릴 수 있다 → 확인 없이');
  assert.deepEqual(mon.calls.at(-1), ['on', 'a', { newConversation: false }]);
  assert.equal((await call('/api/slots/a/on', { newConversation: true })).status, 428, '새 대화로는 지난 대화를 잇지 않는다 → 확인');
  assert.equal((await call('/api/slots/a/on', { newConversation: 'yes', confirm: true })).status, 400);
  assert.equal((await call('/api/slots/a/on', { newConversation: true, confirm: true })).status, 200);
  assert.deepEqual(mon.calls.at(-1), ['on', 'a', { newConversation: true }]);
  assert.equal((await call('/api/slots/a/off', {})).status, 428);
  assert.equal((await call('/api/slots/a/off', { confirm: true })).status, 200);
  assert.deepEqual(mon.calls.at(-1), ['off', 'a', {}]);
  assert.equal((await call('/api/slots/a/on', {}, { 'x-csm-request': undefined })).status, 403, 'CSRF');
  assert.equal(mon.calls.length, 3);
  // 감시가 거절하면 그 상태 코드와 이유를 그대로
  mon.slotOn = () => ({ ok: false, status: 409, error: 'closing' });
  const r = await call('/api/slots/a/on', {});
  assert.deepEqual([r.status, r.body.error], [409, 'closing']);
});

test('전체 설정 (SPEC 14.4 · 14.6): 준 칸만 넘긴다 · 칸이 하나도 없으면 400 · 값 검사 · confirm 필요', async (t) => {
  const mon = await withServer(t);
  const got = [];
  mon.updateAllSettings = (o) => (got.push(o), { ok: true, changed: ['a'] });
  assert.equal((await call('/api/slots/settings', { effort: 'max' })).status, 428);
  assert.equal((await call('/api/slots/settings', { confirm: true })).status, 400, '바꿀 칸이 없다');
  assert.equal((await call('/api/slots/settings', { effort: 'ultra', confirm: true })).status, 400);
  assert.equal((await call('/api/slots/settings', { model: 'haiku', confirm: true })).status, 400);
  assert.equal((await call('/api/slots/settings', { autocompact: { enabled: true, window: '9k' }, confirm: true })).status, 400);
  assert.equal((await call('/api/slots/settings', { effort: 'max', apply: 'later', confirm: true })).status, 400);
  assert.deepEqual(got, [], '거절된 것은 감시까지 가지 않는다');
  assert.deepEqual((await call('/api/slots/settings', { effort: 'max', confirm: true })).body, { ok: true, changed: ['a'] });
  assert.deepEqual(got.at(-1), { model: undefined, effort: 'max', autocompact: undefined, idle: undefined, ultracode: undefined, apply: 'idle', group: undefined });
  await call('/api/slots/settings', { model: 'opus', effort: 'auto', autocompact: { enabled: false, window: 'auto' }, apply: 'now', confirm: true });
  assert.deepEqual(got.at(-1), { model: 'opus', effort: 'auto', autocompact: { enabled: false, window: 'auto' }, idle: undefined, ultracode: undefined, apply: 'now', group: undefined });
  // Ultracode (SPEC 6.7): 켬 · 끔만 · 그 칸 하나만 줘도 된다
  assert.equal((await call('/api/slots/settings', { ultracode: 'on', confirm: true })).status, 400);
  await call('/api/slots/settings', { ultracode: true, confirm: true });
  assert.equal(got.at(-1).ultracode, true);
  await call('/api/slots/settings', { effort: 'max', group: 'hyper', confirm: true });
  assert.equal(got.at(-1).group, 'hyper', '묶음 하나만 (SPEC 12.7)');
  assert.equal((await call('/api/slots/settings', { effort: 'max', group: 3, confirm: true })).status, 400);
  assert.equal((await call('/api/slots/settings', { effort: 'max', confirm: true }, { 'x-csm-request': undefined })).status, 403, 'CSRF');
});

test('새 폴더 (SPEC 12.5): create 는 true · false 만 · 그대로 감시에 넘긴다 (이름 검사는 감시가 한다)', async (t) => {
  const mon = await withServer(t);
  assert.equal((await call('/api/slots', { dir: 'new-proj', create: 'yes' })).status, 400);
  assert.equal(mon.calls.length, 0);
  assert.equal((await call('/api/slots', { dir: 'new-proj', create: true })).status, 200);
  assert.deepEqual([mon.calls.at(-1)[1].dir, mon.calls.at(-1)[1].create], ['new-proj', true]);
  assert.equal((await call('/api/slots', { dir: 'old-proj' })).status, 200);
  assert.equal(mon.calls.at(-1)[1].create, false, '안 주면 있는 폴더에서 고른 것');
});

test('전체 켜기 · 끄기 (SPEC 12.4 · 14.4): 둘 다 confirm 필요 · 슬롯 하나의 경로와 섞이지 않는다', async (t) => {
  const mon = await withServer(t);
  // 전체 켜기도 확인 창의 동작이다 (SPEC 14.4 「API에서도 막는다」 · 2026-12-02 전에는 confirm 없이 받았다)
  assert.equal((await call('/api/slots/on', {})).status, 428);
  assert.equal((await call('/api/slots/on', { group: 'hyper' })).status, 428);
  assert.equal(mon.calls.length, 0);
  assert.deepEqual((await call('/api/slots/on', { confirm: true })).body, { ok: true, done: ['a'], failed: [] });
  assert.deepEqual(mon.calls.at(-1), ['on-all', { group: undefined }]);
  assert.equal((await call('/api/slots/on', { confirm: true, group: 3 })).status, 400);
  assert.equal((await call('/api/slots/off', {})).status, 428);
  assert.equal(mon.calls.length, 1);
  assert.deepEqual((await call('/api/slots/off', { confirm: true })).body, { ok: true, done: ['a'], failed: [] });
  assert.deepEqual(mon.calls.at(-1), ['off-all', { group: undefined }]);
  await call('/api/slots/off', { confirm: true, group: 'hyper' });
  assert.deepEqual(mon.calls.at(-1), ['off-all', { group: 'hyper' }], '묶음 하나만 (SPEC 12.7)');
  assert.equal((await call('/api/slots/off', { confirm: true }, { 'x-csm-request': undefined })).status, 403, 'CSRF');
  assert.equal((await call('/api/slots/on/off', { confirm: true })).status, 200, '이름이 on 인 슬롯 하나를 끄는 경로');
  assert.deepEqual(mon.calls.at(-1), ['off', 'on', {}]);
  // 전체 재시작 (SPEC 8 · 14.4): 언제나 confirm · when 은 idle(기본) · now · 묶음 하나만
  const n = mon.calls.length;
  assert.equal((await call('/api/slots/restart', {})).status, 428);
  assert.equal((await call('/api/slots/restart', { confirm: true, when: 'later' })).status, 400);
  assert.equal(mon.calls.length, n, '확인 · 값 검사를 통과하기 전에는 부르지 않는다');
  assert.deepEqual((await call('/api/slots/restart', { confirm: true })).body, { ok: true, queued: ['a'], waiting: [] });
  assert.deepEqual(mon.calls.at(-1), ['restart-all', { when: 'idle', group: undefined }]);
  await call('/api/slots/restart', { confirm: true, when: 'now', group: 'hyper' });
  assert.deepEqual(mon.calls.at(-1), ['restart-all', { when: 'now', group: 'hyper' }]);
  assert.equal((await call('/api/slots/restart/restart', { confirm: true })).status, 200, '이름이 restart 인 슬롯 하나를 다시 띄우는 경로');
  assert.equal(mon.calls.at(-1)[0], 'restart');
});

test('전체 압축 (SPEC 8.1 · 14.6): 언제나 confirm · when 은 idle(기본) · now · 묶음 하나만 · 감시에는 전체 재시작에 compact 를 달아 넘긴다', async (t) => {
  const mon = await withServer(t, { compactEnabled: true });
  assert.equal((await call('/api/slots/compact', {})).status, 428);
  assert.equal((await call('/api/slots/compact', { confirm: true, when: 'later' })).status, 400);
  assert.equal((await call('/api/slots/compact', { confirm: true, group: 3 })).status, 400);
  assert.equal(mon.calls.length, 0, '확인 · 값 검사를 통과하기 전에는 부르지 않는다');
  assert.deepEqual((await call('/api/slots/compact', { confirm: true })).body, { ok: true, queued: ['a'], waiting: [] });
  assert.deepEqual(mon.calls.at(-1), ['restart-all', { when: 'idle', group: undefined, compact: true }]);
  await call('/api/slots/compact', { confirm: true, when: 'now', group: 'hyper' });
  assert.deepEqual(mon.calls.at(-1), ['restart-all', { when: 'now', group: 'hyper', compact: true }]);
  assert.equal((await call('/api/slots/compact', { confirm: true }, { 'x-csm-request': undefined })).status, 403, 'CSRF');
  assert.equal((await call('/api/slots/compact/compact', { confirm: true })).status, 200, '이름이 compact 인 슬롯 하나를 압축하는 경로');
  assert.equal(mon.calls.at(-1)[0], 'restart');
});

test('쉬는 줄 알고 연 확인 창 (idleSeen · webcode#0): 세션 하나의 재시작 · 압축 · 끄기는 idleSeen 을 감시에 넘긴다 · 감시의 409 busy 를 그대로 (화면이 경고를 붙여 다시 묻는다)', async (t) => {
  const mon = await withServer(t, { compactEnabled: true });
  await call('/api/slots/a/restart', { confirm: true, now: true, idleSeen: true });
  assert.deepEqual(mon.calls.at(-1), ['restart', 'a', { now: true, idleSeen: true }]);
  await call('/api/slots/a/compact', { confirm: true, when: 'now', idleSeen: true });
  assert.deepEqual(mon.calls.at(-1), ['restart', 'a', { now: true, compact: true, idleSeen: true }]);
  await call('/api/slots/a/off', { confirm: true, idleSeen: true });
  assert.deepEqual(mon.calls.at(-1), ['off', 'a', { idleSeen: true }]);
  await call('/api/slots/off', { confirm: true, idleSeen: true });
  assert.deepEqual(mon.calls.at(-1), ['off-all', { group: undefined, idleSeen: true }], '전체 끄기도');
  await call('/api/slots/a/restart', { confirm: true, now: true, idleSeen: 'yes' });
  assert.deepEqual(mon.calls.at(-1), ['restart', 'a', { now: true }], 'true 만');
  // 감시는 다시 본 뒤에 답한다 (Promise) — 409 busy 가 상태 코드로 간다
  const busy = async () => ({ ok: false, status: 409, error: 'busy' });
  mon.requestRestart = busy;
  mon.slotOff = busy;
  for (const [p, b] of [
    ['/api/slots/a/restart', { confirm: true, now: true, idleSeen: true }],
    ['/api/slots/a/compact', { confirm: true, when: 'now', idleSeen: true }],
    ['/api/slots/a/off', { confirm: true, idleSeen: true }],
  ]) {
    const r = await call(p, b);
    assert.deepEqual([r.status, r.body.error], [409, 'busy'], p);
  }
});

/* ───── 읽기: 로그 · 폴더 ───── */
const fs = require('node:fs');
const path = require('node:path');
const { tmp } = require('./helpers.js');

function get(p) {
  return new Promise((resolve, reject) => {
    http
      .get({ host: '127.0.0.1', port, path: p, headers: { host: `127.0.0.1:${PORT}` } }, (res) => {
        let s = '';
        res.on('data', (d) => (s += d));
        res.on('end', () => resolve({ status: res.statusCode, body: s ? JSON.parse(s) : null }));
      })
      .on('error', reject);
  });
}

async function readServer(t, { cfgExtra = {}, events = { read: () => [] }, slots = [], monitor = fakeMonitor(), pc = null, res = null } = {}) {
  const cfg = buildConfig({ port: PORT, allowedHosts: HOSTS, allowLocalUi: true, dryRun: true, ...cfgExtra });
  const server = createServer({ cfg, api: makeApi({ cfg, monitor, events, getSlots: () => slots, token: 'x'.repeat(64), pc, resources: res }) });
  await open(t, server);
}

test('로그 읽기: 종류 · 경고만 · 개수는 1 ~ 200 · 더 보기 커서(시각 + 번호)는 형식이 맞을 때만', async (t) => {
  const seen = [];
  await readServer(t, { events: { read: (o) => (seen.push(o), [{ t: 1, action: 'x' }]) } });
  assert.deepEqual((await get('/api/events')).body, { events: [{ t: 1, action: 'x' }] });
  await get('/api/events?kind=warn&limit=999');
  await get('/api/events?kind=restart&limit=0');
  await get('/api/events?kind=evil&before=1794445634621&beforeId=0300259f5c');
  await get('/api/events?before=1794445634621&beforeId=..%2F..%2Fx');
  await get('/api/events?beforeId=0300259f5c&before=-5');
  await get('/api/events?limit=4&slot=wt-2');
  await get('/api/events?slot=..%2Fx');
  assert.deepEqual(seen.splice(6), [{ limit: 4, slot: 'wt-2' }, { limit: 50 }], '세션 하나의 로그: 이름 형식이 맞을 때만');
  assert.deepEqual(seen, [
    { limit: 50 },
    { limit: 200, level: 'warn' },
    { limit: 1, kind: 'restart' },
    { limit: 50, before: 1794445634621, beforeId: '0300259f5c' },
    { limit: 50, before: 1794445634621 },
    { limit: 50 },
  ]);
});

test('폴더 목록: 관리 중(보호 표시) · 워크스페이스 바로 아래의 다른 폴더만 후보 · 최대 개수', async (t) => {
  const ws = tmp(t, 'csm-apiws-');
  for (const d of ['x', 'y', '.hidden']) fs.mkdirSync(path.join(ws, d));
  fs.writeFileSync(path.join(ws, 'file.txt'), '');
  const slots = [{ id: 'a', title: 'a', dir: 'x', order: 1, protected: true, model: 'auto' }];
  await readServer(t, { cfgExtra: { workspace: ws }, slots, monitor: { ...fakeMonitor(), hasConversation: (d) => d === 'y' } });
  const r = await get('/api/folders');
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.managed, [{ id: 'a', title: 'a', dir: 'x', order: 1, protected: true }], '화면에 필요한 것만');
  assert.deepEqual(r.body.candidates.map((c) => c.dir), ['y'], '관리 중 · 숨김 · 파일은 빼고');
  assert.equal(r.body.candidates[0].conversation, true, '지난 대화가 있으면 추가 창에 「새 대화」');
  assert.equal(r.body.max, 12);
});

test('내부 API 빠진 세션 띄우기 (bin/open-tabs.js): 토큰이 맞을 때만 · 대시보드와 같은 동작 · 기존 탭 수를 같이 준다', async (t) => {
  const mon = await withServer(t);
  assert.equal((await call('/internal/launch-missing', {})).status, 403, '토큰 없음');
  assert.equal((await call('/internal/launch-missing', {}, { 'x-csm-token': 'y'.repeat(64) })).status, 403, '토큰 다름');
  assert.equal((await call('/internal/launch-missing', {}, { 'x-csm-token': 'x'.repeat(64), 'tailscale-user-login': 'me@github' })).status, 403, '밖에서 온 요청');
  assert.equal(mon.calls.length, 0);
  mon.snap = { slots: [], legacy: 2 };
  const r = await call('/internal/launch-missing', {}, { 'x-csm-token': 'x'.repeat(64) });
  assert.deepEqual([r.status, r.body], [200, { launched: [], legacy: 2 }]);
  assert.deepEqual(mon.calls, [['missing', 'missing']]);
});

test('내부 API 훅의 알림 (bin/hook.js · SPEC 8.4): 토큰이 맞을 때만 · 감시에 그대로 넘긴다', async (t) => {
  const mon = await withServer(t);
  const got = [];
  mon.onHook = (b) => (got.push(b), { ok: true });
  assert.equal((await call('/internal/hook', { event: 'PreCompact', sessionId: 's-1' })).status, 403, '토큰 없음');
  assert.equal((await call('/internal/hook', { event: 'PreCompact', sessionId: 's-1' }, { 'x-csm-token': 'x'.repeat(64), 'tailscale-user-login': 'me@github' })).status, 403, '밖에서 온 요청');
  assert.deepEqual(got, []);
  const r = await call('/internal/hook', { event: 'PreCompact', sessionId: 's-1', trigger: 'manual' }, { 'x-csm-token': 'x'.repeat(64) });
  assert.deepEqual([r.status, r.body, got], [200, { ok: true }, [{ event: 'PreCompact', sessionId: 's-1', trigger: 'manual' }]]);
});

test('내부 API 알림 부탁 (/internal/notify · SPEC 14.8): 토큰이 맞을 때만 · 알림에 그대로 넘기고 답의 status 를 따른다', async (t) => {
  const mon = await withServer(t);
  const got = [];
  mon.notify = { external: (b) => (got.push(b), b.id ? { ok: true, sent: true } : { ok: false, status: 400, error: 'id' }) };
  assert.equal((await call('/internal/notify', { id: 'a', title: 't' })).status, 403, '토큰 없음');
  assert.deepEqual(got, []);
  const tok = { 'x-csm-token': 'x'.repeat(64) };
  const r = await call('/internal/notify', { id: 'a', title: 't' }, tok);
  assert.deepEqual([r.status, r.body], [200, { ok: true, sent: true }]);
  assert.equal((await call('/internal/notify', { title: 't' }, tok)).status, 400);
});

test('내부 API 번호 카드 (/internal/command · SPEC 18.2): 토큰 · cmd · 슬롯을 보고 번호만 넘긴다 · 409 는 why 그대로', async (t) => {
  const mon = await withServer(t);
  const got = [];
  let reply = { ok: true };
  mon.sendCard = async (...a) => (got.push(a), reply);
  const tok = { 'x-csm-token': 'x'.repeat(64) };
  const body = { slot: 'a', cmd: 'card', n: 3, text: '다른 글' };
  assert.equal((await call('/internal/command', body)).status, 403, '토큰 없음');
  assert.equal((await call('/internal/command', { ...body, cmd: 'resume' }, tok)).status, 400);
  assert.equal((await call('/internal/command', { ...body, slot: 'a b' }, tok)).status, 400);
  assert.deepEqual(got, []);
  let r = await call('/internal/command', body, tok);
  assert.deepEqual([r.status, r.body, got], [200, { ok: true }, [['a', 3]]], '글은 넘기지 않는다');
  reply = { ok: false, status: 409, why: 'ask' };
  r = await call('/internal/command', body, tok);
  assert.deepEqual([r.status, r.body], [409, { ok: false, why: 'ask' }]);
});

test('탭 다시 만들기: 예약은 confirm 없으면 428 · 취소는 바로', async (t) => {
  const mon = await withServer(t);
  const got = [];
  mon.scheduleRecreate = () => (got.push('schedule'), { ok: true });
  mon.cancelRecreate = () => (got.push('cancel'), { ok: true, changed: true });
  assert.equal((await call('/api/recreate', {})).status, 428);
  assert.deepEqual((await call('/api/recreate', { confirm: true })).body, { ok: true });
  assert.deepEqual((await call('/api/recreate', { cancel: true })).body, { ok: true, changed: true });
  assert.deepEqual(got, ['schedule', 'cancel']);
  mon.scheduleRecreate = () => ({ ok: false, status: 409, error: 'legacy' });
  const r = await call('/api/recreate', { confirm: true });
  assert.deepEqual([r.status, r.body.error], [409, 'legacy']);
});

test('폴더 목록 · 여러 단계 (SPEC 12.1): ?parent= 로 그 폴더의 하위 폴더 · 틀린 parent 는 400 (경로를 직접 받지 않는다)', async (t) => {
  const ws = tmp(t, 'csm-apiws2-');
  for (const d of ['x/a', 'x/b/c', 'y']) fs.mkdirSync(path.join(ws, d), { recursive: true });
  const slots = [{ id: 'xa', title: 'xa', dir: 'x/a', order: 1, protected: false, model: 'auto' }];
  await readServer(t, { cfgExtra: { workspace: ws }, slots, monitor: { ...fakeMonitor(), hasConversation: (d) => d === 'x/b' } });
  const r = await get('/api/folders?parent=x');
  assert.equal(r.status, 200);
  assert.equal(r.body.parent, 'x');
  assert.deepEqual(r.body.children, [
    { name: 'a', dir: 'x/a', managed: true, sub: false, conversation: false },
    { name: 'b', dir: 'x/b', managed: false, sub: true, conversation: true },
  ]);
  assert.deepEqual(r.body.candidates.map((c) => c.dir), ['x/b']);
  assert.equal((await get('/api/folders?parent=x%5Cb')).body.parent, 'x/b', '\\ 도 받아 / 로');
  for (const bad of ['..', '..%2Fx', 'C%3A%2Fx', 'missing', 'x%2F..%2Fy']) assert.equal((await get('/api/folders?parent=' + bad)).status, 400, bad);
});

test('순서: confirm 없이 · 슬롯 id 배열만 (모양이 틀리면 400 · 감시에 닿지 않음)', async (t) => {
  const mon = await withServer(t);
  for (const bad of [{}, { order: 'a,b' }, { order: ['a', 'b/c'] }, { order: [1, 2] }, { order: Array.from({ length: 13 }, (_, i) => `s${i}`) }]) assert.equal((await call('/api/slots/order', bad)).status, 400, JSON.stringify(bad));
  assert.equal(mon.calls.length, 0);
  assert.equal((await call('/api/tabs/arrange', {}, { 'x-csm-request': undefined })).status, 403, '탭 정렬 · CSRF');
  assert.equal((await call('/api/tabs/arrange', {})).status, 200, '탭 정렬 — confirm 없이 (되돌리기 쉽다)');
  assert.deepEqual(mon.calls.pop(), ['arrange']);
  const r = await call('/api/slots/order', { order: ['b', 'a'] });
  assert.equal(r.status, 200);
  assert.deepEqual(mon.calls[0], ['order', ['b', 'a']]);
});


test('폰 알림: 기능이 없으면 503 · 구독 모양 · 기기 번호 모양을 보고 감시로 · 묶음 값은 감시가 본다 · confirm 없이', async (t) => {
  const mon = await withServer(t);
  assert.equal((await call('/api/push', { action: 'group', group: 'ask', enabled: false })).status, 503);
  const calls = [];
  mon.notify = {
    on: true,
    subscribe: (o) => (calls.push(['subscribe', o]), { ok: true, id: 'abcdef012345' }),
    unsubscribe: (id) => (calls.push(['unsubscribe', id]), { ok: true, changed: true }),
    test: async (id) => (calls.push(['test', id]), { ok: true, status: 201 }),
    setGroup: (g, on) => (calls.push(['group', g, on]), g === 'ask' ? { ok: true, changed: true } : { ok: false, status: 400, error: 'group' }),
  };
  for (const bad of [{ action: 'subscribe' }, { action: 'subscribe', subscription: { endpoint: 1, keys: {} } }, { action: 'subscribe', subscription: { endpoint: 'x' } }, { action: 'subscribe', subscription: { endpoint: 'x', keys: {} }, name: 3 }, { action: 'test', id: '../x' }, { action: 'unsubscribe' }, { action: 'nope' }]) {
    assert.equal((await call('/api/push', bad)).status, 400, JSON.stringify(bad));
  }
  assert.equal(calls.length, 0);
  const r = await call('/api/push', { action: 'subscribe', subscription: { endpoint: 'https://fcm.googleapis.com/fcm/send/x', keys: { p256dh: 'p', auth: 'a', extra: 'z' } }, name: 'Android · Chrome' });
  assert.deepEqual(r, { status: 200, body: { ok: true, id: 'abcdef012345' } });
  assert.deepEqual(calls[0], ['subscribe', { endpoint: 'https://fcm.googleapis.com/fcm/send/x', keys: { p256dh: 'p', auth: 'a' }, name: 'Android · Chrome' }], '열쇠는 두 칸만 넘긴다');
  assert.equal((await call('/api/push', { action: 'test', id: 'abcdef012345' })).status, 200);
  assert.equal((await call('/api/push', { action: 'unsubscribe', id: 'abcdef012345' })).status, 200);
  assert.equal((await call('/api/push', { action: 'group', group: 'ask', enabled: false })).status, 200);
  assert.equal((await call('/api/push', { action: 'group', group: 'zzz', enabled: false })).status, 400);
  assert.equal((await call('/api/push', { action: 'group', group: 'ask', enabled: false }, { origin: 'http://evil.example' })).status, 403, 'CSRF');
});

test('폰 알림 · 조용한 시간: 준 칸만 감시로 (값 검사는 감시)', async (t) => {
  const mon = await withServer(t);
  const calls = [];
  mon.notify = { on: true, setQuiet: (o) => (calls.push(o), { ok: true, changed: true }) };
  assert.equal((await call('/api/push', { action: 'quiet', enabled: true, from: 22 })).status, 200);
  assert.deepEqual(calls[0], { enabled: true, from: 22, to: undefined, keep: undefined });
});

test('상태 읽기: 이 PC 의 CPU · 메모리는 읽을 때 값 (점검 사이에도 바뀐다)', async (t) => {
  let cpu = 30;
  await readServer(t, { pc: { view: () => ({ cpu: cpu++, mem: 50 }) } });
  assert.deepEqual((await get('/api/status')).body.pc, { cpu: 30, mem: 50 });
  assert.deepEqual((await get('/api/status')).body.pc, { cpu: 31, mem: 50 });
});

test('상태 읽기: PC 값을 못 받으면 null (계기판에서 그 칸이 빠진다)', async (t) => {
  await readServer(t);
  const b = (await get('/api/status')).body;
  assert.equal(b.pc, null);
  assert.equal(b.slotUse, null);
  assert.equal((await get('/api/pc')).status, 503, '자원을 못 받은 데몬');
});

test('자원 (SPEC 14.15): 읽는 동안만 잰다 — 상태 읽기는 「화면이 열려 있다」 · 자원 읽기는 「자원 화면을 본다」 · 값은 그대로 준다', async (t) => {
  const touched = [];
  const everys = [];
  const res = { touch: (full, every) => (touched.push(full), everys.push(every)), slotUsage: () => ({ a: { cpu: 1.5, mem: 100 } }), view: () => ({ pc: { cpu: 3 }, procs: [{ name: 'node', n: 2, cpu: 1, mem: 5 }] }) };
  const monitor = fakeMonitor();
  monitor.snap = { ...monitor.snap, usage: { fiveHour: { pct: 10 } } };
  await readServer(t, { res, monitor });
  const st = (await get('/api/status')).body;
  assert.deepEqual(st.slotUse, { a: { cpu: 1.5, mem: 100 } });
  assert.deepEqual(st.usage, { fiveHour: { pct: 10 } }, '사용량(세션 · 주간 한도)은 그대로 — 이름이 겹치지 않는다');
  assert.deepEqual(touched, [false]);
  assert.deepEqual((await get('/api/pc')).body, { pc: { cpu: 3 }, procs: [{ name: 'node', n: 2, cpu: 1, mem: 5 }] });
  assert.deepEqual(touched, [false, true]);
  await get('/api/events');
  assert.deepEqual(touched, [false, true], '다른 읽기는 재게 하지 않는다');
  // 주기 (화면의 설정): 1 · 2 · 5초만 — 다른 값은 1초
  everys.length = 0;
  for (const q of ['', '?every=1', '?every=2', '?every=5', '?every=0.1', '?every=3', '?every=x', '?every=-5']) await get(`/api/pc${q}`);
  assert.deepEqual(everys, [1000, 1000, 2000, 5000, 1000, 1000, 1000, 1000]);
});

test('자원 (SPEC 14.15): 지난 1시간은 칸이 바뀔 때만 다시 보낸다 (h = 화면이 가진 마지막 칸)', async (t) => {
  const hist = { step: 30, end: 90_000, cpu: [1, 2], mem: [3, 4] };
  await readServer(t, { res: { touch: () => {}, slotUsage: () => null, view: () => ({ pc: { cpu: 3 }, hist: { ...hist } }) } });
  assert.deepEqual((await get('/api/pc')).body.hist, hist, '처음에는 준다');
  assert.deepEqual((await get('/api/pc?h=60000')).body.hist, hist, '칸이 바뀌었다');
  const same = (await get('/api/pc?every=1&h=90000')).body;
  assert.equal('hist' in same, false, '같은 칸이면 뺀다');
  assert.deepEqual(same.pc, { cpu: 3 });
  assert.deepEqual((await get('/api/pc?h=x')).body.hist, hist);
});

test('모델 전환 (SPEC 7.2 · 2026-11-28): fable · opus · sonnet 가운데 아무것이나 · confirm 필요 — 한도 때 모델은 confirm 없이 (값은 모드 엔진이 본다)', async (t) => {
  const mon = await withServer(t);
  for (const target of ['fable', 'opus', 'sonnet']) {
    assert.equal((await call('/api/mode', { target })).status, 428, `${target}: confirm 없음`);
    assert.equal((await call('/api/mode', { target, confirm: true })).status, 200);
    assert.deepEqual(mon.calls.at(-1), ['mode', target, { force: false }]);
  }
  assert.equal((await call('/api/mode', { target: 'fable', confirm: true, force: true })).status, 200);
  assert.deepEqual(mon.calls.at(-1), ['mode', 'fable', { force: true }]);
  assert.equal((await call('/api/settings', { fallbackModel: 'sonnet' })).status, 200);
  assert.deepEqual(mon.calls.at(-1), ['fallback', 'sonnet']);
});
