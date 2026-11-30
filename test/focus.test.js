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
  // 세션 이름 (Claude Code 가 탭 제목에 쓴 것): base64 로 넘긴다 · 줄바꿈 · 너무 긴 것 · 빈 것은 넘기지 않는다
  await focusTab(cfg, 'a', { run: run('ok'), name: '-hyper hq 에이전트 ' });
  assert.deepEqual(calls[3].args.slice(-4), ['-Title', 'a', '-NameB64', Buffer.from('-hyper hq 에이전트', 'utf8').toString('base64')]);
  for (const bad of ['', '   ', 'a\nb', 'x'.repeat(121), 42, null]) {
    calls.length = 0;
    await focusTab(cfg, 'a', { run: run('ok'), name: bad });
    assert.equal(calls[0].args.includes('-NameB64'), false, JSON.stringify(bad));
  }
  // 스크립트: 제목이 슬롯 이름 · 「상태 표시 + 슬롯 이름」 · 「상태 표시 + 세션 이름」인 탭을 찾는다 (슬롯 이름이 앞선다)
  const ps = fs.readFileSync(path.join(__dirname, '..', 'bin', 'focus-tab.ps1'), 'utf8');
  assert.match(ps, /\$bare = \$n -replace '\^\\S\{1,3\}\\s\+', ''/);
  assert.match(ps, /\(\$n -ceq \$Title\) -or \(\$bare -ceq \$Title\)/);
  assert.match(ps, /\(\$n -ceq \$Name\) -or \(\$bare -ceq \$Name\)/);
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
  // 그 슬롯에 떠 있는 세션의 이름을 같이 넘긴다 (Claude Code 가 쓴 탭 제목에서 찾게)
  const seen = [];
  mon.focusFn = async (c, title, o) => (seen.push([title, o]), 'ok');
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
