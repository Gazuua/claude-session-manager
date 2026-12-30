'use strict';
/* 세션 탭으로 가기 (SPEC 14.7 · 사용자 승인 2026-11-28): 탭 이름 = 슬롯 이름 · 트레이 → 내부 API → win/focus.js → 도우미 (win/helper.js) */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { focusTab } = require('../src/win/focus.js');
const { buildConfig } = require('../src/config.js');
const { createServer } = require('../src/server/http.js');
const { makeApi } = require('../src/server/api.js');
const { computeSpec, launchEnv } = require('../src/claude/launchspec.js');
const { newSlot } = require('../src/slots.js');
const { makeMonitor } = require('./kit.js');

test('탭 제목 (설정 tabTitle): 기본은 Claude Code 가 정한다 (상태 표시 · 세션 이름) · slot 이면 claude 가 제목을 못 바꾼다 — 래퍼는 계획의 값만 따르고 물려받은 값은 뺀다', () => {
  const spec = (cfg) => computeSpec(newSlot({ id: 'a', title: 'a', dir: 'a', order: 1 }), 'fable', cfg);
  const cfg = buildConfig({});
  assert.equal(cfg.tabTitle, 'claude');
  assert.equal(launchEnv(spec(cfg), cfg).CLAUDE_CODE_DISABLE_TERMINAL_TITLE, undefined, '기본: 넘기지 않는다 (탭에 ✳ · ◐◑ 가 보인다)');
  const fixed = buildConfig({ tabTitle: 'slot' });
  assert.equal(launchEnv(spec(fixed), fixed).CLAUDE_CODE_DISABLE_TERMINAL_TITLE, '1');
  assert.throws(() => buildConfig({ tabTitle: 'none' }), /tabTitle/);
  const tab = fs.readFileSync(path.join(__dirname, '..', 'bin', 'tab.js'), 'utf8');
  assert.match(tab, /plan\.env\.CLAUDE_CODE_DISABLE_TERMINAL_TITLE === '1'/);
  assert.match(tab, /CLAUDE_CODE_DISABLE_TERMINAL_TITLE\$\/i\.test\(k\)\) delete base\[k\]/, '물려받은 값은 뺀다 (WT 는 부른 쪽의 환경 변수를 새 탭에 넘긴다)');
});

test('이름 없는 대화에는 슬롯 이름을 붙인다 (--name) — 새 대화 · 아무도 이름을 안 붙인 것을 본 대화 · 사용자가 붙인 이름은 덮지 않는다', (t) => {
  const { planFor } = require('../src/claude/launchplan.js');
  const { initialState } = require('../src/engine/state.js');
  const { fakeHome, transcriptPath, writeJsonl, uuid, L } = require('./helpers.js');
  const home = fakeHome(t);
  const ws = 'C:\\w';
  const mk = (over = {}) => buildConfig({ workspace: ws, claudeHome: home, defaultSlots: [{ id: 'a', title: 'tab-a', dir: 'a' }], ...over });
  const slots = [newSlot({ id: 'a', title: 'tab-a', dir: 'a', order: 1 })];
  const nameOf = (p) => (p.args.includes('--name') ? p.args[p.args.indexOf('--name') + 1] : null);
  // 새 대화
  const st = initialState();
  assert.equal(nameOf(planFor({ cfg: mk(), slots, state: st, slotId: 'a', phase: 'start', consume: false })), 'tab-a');
  assert.equal(nameOf(planFor({ cfg: mk({ tabTitle: 'slot' }), slots, state: initialState(), slotId: 'a', phase: 'start', consume: false })), null, 'tabTitle: slot 이면 붙이지 않는다 (제목에 안 쓰인다)');
  // 이어 가는 대화
  const sid = uuid();
  writeJsonl(transcriptPath(home, path.join(ws, 'a'), sid), [L.assistant(Date.now(), 'claude-fable-5-2', {})]);
  const run = (slotState) => {
    const state = initialState();
    state.slots.a = { sessionId: sid, ...slotState };
    const p = planFor({ cfg: mk(), slots, state, slotId: 'a', phase: 'start', consume: false });
    return [p.args.slice(0, 2), nameOf(p)];
  };
  assert.deepEqual(run({}), [['--resume', sid], null], '누가 붙였는지 모르면 붙이지 않는다');
  assert.deepEqual(run({ nameSource: 'user' }), [['--resume', sid], null], '사용자가 붙인 이름은 덮지 않는다');
  assert.deepEqual(run({ nameSource: 'derived' }), [['--resume', sid], 'tab-a'], '아무도 안 붙인 대화 → 슬롯 이름');
});

test('win/focus.js: 도우미에 묻는다 · ok/notfound 만 · 틀린 이름 · 도우미가 없으면 묻지 않음 · 세션 이름은 한 줄만', async () => {
  const asked = [];
  let answer = 'ok';
  const helper = { ask: async (op, a) => (asked.push([op, a]), answer), lastError: '', why: '' };
  assert.equal(await focusTab('hyper_hq-wt1', { helper, name: ' -내 세션 ' }), 'ok');
  assert.deepEqual(asked, [['focus', { title: 'hyper_hq-wt1', name: '-내 세션' }]]);
  answer = 'notfound';
  assert.equal(await focusTab('a', { helper }), 'notfound');
  for (const x of [null, 'zz', { result: 'ok' }]) {
    answer = x;
    assert.equal(await focusTab('a', { helper }), 'error');
  }
  const n = asked.length;
  assert.equal(await focusTab('a b; rm', { helper }), 'error');
  assert.equal(await focusTab('a'), 'error');
  assert.equal(asked.length, n);
  for (const bad of ['', '  ', 'x'.repeat(121), 'a\nb', 7]) {
    await focusTab('a', { helper, name: bad });
    assert.equal(asked.at(-1)[1].name, null, JSON.stringify(bad));
  }
});

test('감시 focusSlot: 탭이 없으면 notab · 있으면 슬롯 이름으로 · 모르는 슬롯 404 · 트레이 목록은 이름 · 상태 · 탭만', async (t) => {
  const { mon, calls } = makeMonitor(t, {});
  assert.equal((await mon.focusSlot('zz')).status, 404);
  mon.viewById = (id) => ({ id, tab: id === 'a' });
  assert.deepEqual(await mon.focusSlot('b'), { ok: true, result: 'notab' });
  assert.deepEqual(await mon.focusSlot('a'), { ok: true, result: 'ok' });
  assert.deepEqual(calls.focuses, ['a']);
  // 그 슬롯에 떠 있는 세션의 이름을 같이 넘긴다 (Claude Code 가 쓴 탭 제목에서 찾게)
  const seen = [];
  mon.focusFn = async (title, o) => (seen.push([title, o]), 'ok');
  mon.lastBySlot = new Map([['a', { pid: 1, name: 'hyper hq wt 1' }]]);
  await mon.focusSlot('a');
  mon.lastBySlot = new Map();
  await mon.focusSlot('a');
  assert.deepEqual(seen, [['a', { name: 'hyper hq wt 1' }], ['a', { name: null }]]);
  mon.snap = { slots: [{ id: 'a', title: 'a', status: 'busy', tab: true, parked: false, stall: { at: 1, kind: 'reply' }, dir: 'secret', git: {} }] };
  assert.deepEqual(mon.traySlots(), [{ id: 'a', title: 'a', status: 'busy', tab: true, parked: false, stall: true }]);
});

test('/internal/focus · /internal/slots: 내부 토큰만 · 슬롯 이름 검사', async (t) => {
  const PORT = 18798;
  const cfg = buildConfig({ port: PORT, allowedHosts: [`127.0.0.1:${PORT}`], dryRun: true });
  const seen = [];
  const monitor = { snap: null, notify: null, focusSlot: async (id) => (seen.push(id), { ok: true, result: 'ok' }), traySlots: () => [{ id: 'a', title: 'a', status: 'idle', tab: true }] };
  const server = createServer({ cfg, api: makeApi({ cfg, monitor, events: { read: () => [] }, getSlots: () => [], token: 'y'.repeat(64) }) });
  await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  const call = (p, body, tok) =>
    new Promise((resolve, reject) => {
      const r = http.request({ host: '127.0.0.1', port: PORT, path: p, method: 'POST', headers: { host: `127.0.0.1:${PORT}`, 'content-type': 'application/json', ...(tok ? { 'x-csm-token': tok } : {}) } }, (res) => {
        let s = '';
        res.on('data', (d) => (s += d));
        res.on('end', () => resolve({ status: res.statusCode, body: s ? JSON.parse(s) : null }));
      });
      r.on('error', reject);
      r.end(JSON.stringify(body));
    });
  assert.equal((await call('/internal/focus', { slot: 'a' })).status, 403, '토큰 없음');
  assert.equal((await call('/internal/focus', { slot: 'a b' }, 'y'.repeat(64))).status, 400);
  assert.deepEqual((await call('/internal/focus', { slot: 'a' }, 'y'.repeat(64))).body, { ok: true, result: 'ok' });
  assert.deepEqual(seen, ['a']);
  assert.deepEqual((await call('/internal/slots', {}, 'y'.repeat(64))).body, { slots: [{ id: 'a', title: 'a', status: 'idle', tab: true }] });
});

test('화면의 「열기」 → POST /api/slots/:id/focus: 이 PC 의 브라우저만 · CSRF · 상태의 here (사용자 요청 2026-12-30)', async (t) => {
  const cfg = buildConfig({ allowedHosts: ['my-pc.example.ts.net', '127.0.0.1:8765'], allowedLogins: ['me@github'], dryRun: true });
  const seen = [];
  const monitor = { snap: { slots: [], now: 1 }, focusSlot: async (id) => (seen.push(id), id === 'zz' ? { ok: false, status: 404, error: 'slot' } : { ok: true, result: id === 'b' ? 'notfound' : 'ok' }) };
  const server = createServer({ cfg, api: makeApi({ cfg, monitor, events: { read: () => [] }, getSlots: () => [], token: 'y'.repeat(64) }) });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  const call = (method, p, from, extra = {}) =>
    new Promise((resolve, reject) => {
      const headers = { host: 'my-pc.example.ts.net', origin: 'https://my-pc.example.ts.net', 'content-type': 'application/json', 'x-csm-request': '1', 'tailscale-user-login': 'me@github', 'x-forwarded-for': from, ...extra };
      const r = http.request({ host: '127.0.0.1', port: server.address().port, path: p, method, headers }, (res) => {
        let s = '';
        res.on('data', (d) => (s += d));
        res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(s) }));
      });
      r.on('error', reject);
      r.end(method === 'POST' ? '{}' : undefined);
    });
  const PC = '127.0.0.1'; // 이 PC 의 주소 가운데 어느 PC 에나 있는 것
  const PHONE = '203.0.113.9';
  assert.equal((await call('GET', '/api/status', PC)).body.here, true);
  assert.equal((await call('GET', '/api/status', PHONE)).body.here, false);
  assert.deepEqual(await call('POST', '/api/slots/a/focus', PC), { status: 200, body: { ok: true, result: 'ok' } });
  assert.equal((await call('POST', '/api/slots/b/focus', PC)).body.result, 'notfound');
  assert.equal((await call('POST', '/api/slots/zz/focus', PC)).status, 404);
  assert.deepEqual(seen.splice(0), ['a', 'b', 'zz']);
  assert.deepEqual(await call('POST', '/api/slots/a/focus', PHONE), { status: 403, body: { error: 'here' } }, '폰에서 PC 의 앞 창을 바꾸지 않는다');
  assert.equal((await call('POST', '/api/slots/a/focus', PC, { origin: 'https://evil.example' })).status, 403, 'CSRF');
  assert.equal((await call('GET', '/api/slots/a/focus', PC)).status, 404, 'GET 으로는 안 된다');
  assert.deepEqual(seen, []);
});

test('알림: 트레이 알림에는 슬롯 (누르면 그 탭) · 폰 알림에는 안 싣는다', async (t) => {
  const { mon, events } = makeMonitor(t, { config: { access: 'local', allowedHosts: ['127.0.0.1:8765'] } });
  events.append({ kind: 'system', level: 'warn', action: '멈춘 듯', slot: 'a', text: '응답 없음 · 16분째 기록 없음' });
  assert.equal(mon.notify.notices(0).notices[0].slot, 'a');
  const sent = [];
  const p = makeMonitor(t, { pushSend: async (dev, payload) => (sent.push(payload), { status: 201 }) });
  p.mon.notify.subscribe({ endpoint: 'https://fcm.googleapis.com/fcm/send/x', keys: { p256dh: 'BOr4X8Hu7nO9vnGQ0uSRRPMQyLlRCszJ5pqIjpsErdA2pCUaxrhY5C7OGlOTRe1C3fWgBcYbhH6OmUjl3b55Nxg', auth: 'Y7eWLjqDqZ9eTgf8PqVOAw' } });
  p.events.append({ kind: 'system', level: 'warn', action: '멈춘 듯', slot: 'a', text: 'x' });
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(sent.length, 1);
  assert.equal('slot' in sent[0], false);
});

test('트레이: 누르면 앞으로 가져오기를 허락하고 데몬에게 (기다리지 않음) · 세션 목록은 메뉴를 열 때', () => {
  const bin = path.join(__dirname, '..', 'bin');
  const tray = ['tray.ps1', ...fs.readdirSync(path.join(bin, 'tray')).filter((f) => /\.(ps1|cs)$/.test(f)).map((f) => `tray/${f}`)].map((f) => fs.readFileSync(path.join(bin, f), 'utf8')).join('\n'); // bin/tray.ps1 + 나눠 둔 것 (bin/tray/*.ps1 · *.cs)
  assert.match(tray, /AllowSetForegroundWindow\(-1\)/);
  assert.match(tray, /\/internal\/focus/);
  assert.match(tray, /\$menu\.add_Opening\(\{[^\n]*Update-Ui; try \{ Update-Sessions \}/);
  assert.match(tray, /\$httpFocus\.SendAsync\(\$req\)/, '기다리지 않음');
});

test('세션 이름을 누가 붙였는지 (nameSource): 떠 있는 세션에서 배운다 — 뜬 지 30초가 지난 뒤의 값만 (막 뜬 세션은 이름을 되찾기 전일 수 있다)', async (t) => {
  const { sessionFile, uuid } = require('./helpers.js');
  const w = makeMonitor(t, {});
  const T = w.getNow();
  const file = path.join(w.home, 'sessions', '101.json');
  const write = (nameSource, startedAt) => {
    sessionFile(w.home, { pid: 101, sessionId: uuid(), cwd: path.join(w.ws, 'a'), startedAt });
    fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), nameSource }));
  };
  w.state.slots.a = { claudePid: 101, wrapperPid: 201 };
  write('derived', T - 1000);
  await w.mon.tick();
  assert.equal(w.state.slots.a.nameSource, undefined, '뜬 지 1초 — 아직 적지 않는다');
  w.setNow(T + 31_000);
  await w.mon.tick();
  assert.equal(w.state.slots.a.nameSource, 'derived');
  write('user', T - 1000);
  await w.mon.tick();
  assert.equal(w.state.slots.a.nameSource, 'user', '사용자가 이름을 붙이면 따라간다');
});
