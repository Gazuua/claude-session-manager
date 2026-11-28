'use strict';
/* 세션 탭으로 가기 (SPEC 14.7 · 사용자 승인 2026-11-28): 탭 이름 = 슬롯 이름 · 트레이 → 내부 API → win/focus.js → bin/focus-tab.ps1 */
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

test('띄우는 claude 는 탭 제목을 덮어쓰지 않는다 (CLAUDE_CODE_DISABLE_TERMINAL_TITLE) — 래퍼도 그 값만 받는다', () => {
  const cfg = buildConfig({});
  assert.equal(launchEnv(computeSpec(newSlot({ id: 'a', title: 'a', dir: 'a', order: 1 }), 'fable', cfg)).CLAUDE_CODE_DISABLE_TERMINAL_TITLE, '1');
  const tab = fs.readFileSync(path.join(__dirname, '..', 'bin', 'tab.js'), 'utf8');
  assert.match(tab, /plan\.env\.CLAUDE_CODE_DISABLE_TERMINAL_TITLE === '1'/);
});

test('win/focus.js: Windows PowerShell 5.1 로 bin/focus-tab.ps1 -Title · 셸 없이 · ok/notfound 만 · 틀린 이름은 부르지 않음', async () => {
  const cfg = buildConfig({ dryRun: true });
  const calls = [];
  const run = (out) => async (file, args, opts) => (calls.push({ file, args, opts }), { code: 0, out });
  assert.equal(await focusTab(cfg, 'hyper_hq-wt1', { run: run('ok\r\n') }), 'ok', 'dry-run 에서도 한다 (바꾸는 것 없음)');
  assert.match(calls[0].file, /WindowsPowerShell\\v1\.0\\powershell\.exe$/i);
  assert.deepEqual(calls[0].args.slice(-3), [path.join(cfg.root, 'bin', 'focus-tab.ps1'), '-Title', 'hyper_hq-wt1']);
  assert.equal(calls[0].opts.shell, undefined);
  assert.equal(await focusTab(cfg, 'a', { run: run('notfound') }), 'notfound');
  assert.equal(await focusTab(cfg, 'a', { run: run('error 거부') }), 'error');
  assert.equal(await focusTab(cfg, 'a b; rm', { run: run('ok') }), 'error');
  assert.equal(calls.length, 3, '틀린 이름은 부르지 않았다');
});

test('bin/focus-tab.ps1: 입력 없이 고르기 · 되살리기 · 앞으로만 · 이름은 정해 둔 글자만', () => {
  const ps = fs.readFileSync(path.join(__dirname, '..', 'bin', 'focus-tab.ps1'), 'utf8');
  assert.equal(ps.charCodeAt(0), 0xfeff, 'BOM');
  assert.match(ps, /ValidatePattern\('\^\[A-Za-z0-9_-\]\{1,40\}\$'\)/);
  assert.match(ps, /CASCADIA_HOSTING_WINDOW_CLASS/);
  assert.match(ps, /SelectionItemPattern/);
  assert.doesNotMatch(ps, /SendKeys|SendInput|keybd_event|WriteConsoleInput/, '입력은 보내지 않는다');
});

test('감시 focusSlot: 탭이 없으면 notab · 있으면 슬롯 이름으로 · 모르는 슬롯 404 · 트레이 목록은 이름 · 상태 · 탭만', async (t) => {
  const { mon, calls } = makeMonitor(t, {});
  assert.equal((await mon.focusSlot('zz')).status, 404);
  mon.viewById = (id) => ({ id, tab: id === 'a' });
  assert.deepEqual(await mon.focusSlot('b'), { ok: true, result: 'notab' });
  assert.deepEqual(await mon.focusSlot('a'), { ok: true, result: 'ok' });
  assert.deepEqual(calls.focuses, ['a']);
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
  const tray = fs.readFileSync(path.join(__dirname, '..', 'bin', 'tray.ps1'), 'utf8');
  assert.match(tray, /AllowSetForegroundWindow\(-1\)/);
  assert.match(tray, /\/internal\/focus/);
  assert.match(tray, /\$menu\.add_Opening\(\{ Update-Ui; try \{ Update-Sessions \}/);
  assert.match(tray, /\$httpFocus\.SendAsync\(\$req\)/, '기다리지 않음');
});
