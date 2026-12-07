'use strict';
/* 여러 세션을 골라 그 세션들만 (SPEC 12.8 · 사용자 요청 2026-12-04 「세션 여러 개 선택해서 선택 세션들만 조작」)
 *   서버: 「전체」 동작(설정 · 재시작 · 압축 · 켜기 · 끄기 · 작업 명령)의 범위 = 전체 · 묶음 하나 · 고른 세션들 { ids } (slots.js scopeSlots · server/api.js scopeOf)
 *   화면: PC 는 머리의 「선택」 · 폰은 줄을 길게 누른다 (2026-12-05) → 줄을 눌러 고른다 → 「전체」 메뉴가 「선택 n」 — 눌러 보는 것은 가짜 문서 위에서 (test/web-actions.test.js 와 같은 방식) */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { readJson } = require('../src/lib/store.js');
const { scopeSlots, scopeLabel, scopeError } = require('../src/slots.js');
const { makeApi } = require('../src/server/api.js');
const { sessionFile, uuid } = require('./helpers.js');
const { makeMonitor } = require('./kit.js');
const fx = require('../tools/ui-compare/fixture.js');

/* ───── 서버 ───── */

const HOST = '127.0.0.1:8765';

function world(t) {
  const w = makeMonitor(t, {
    slots: [
      { id: 'a', title: 'a', dir: 'a' },
      { id: 'b', title: 'b', dir: 'b' },
      { id: 'c', title: 'c', dir: 'c' },
      { id: 'p', title: 'p', dir: 'p', protected: true },
    ],
    config: { dryRun: false, idleDebounceSec: 0, restartGapSec: 0, allowedHosts: [HOST] },
    ppid: (pid) => pid + 100, // claude(n) 의 부모 = 래퍼(n + 100)
    procQuery: async (pids) => new Map(pids.map((p) => [p, { start: `13440000000000${p}`, name: p > 100 ? 'node' : 'claude', ppid: p > 100 ? 1 : p + 100 }])),
  });
  // a · b · c 가 래퍼 탭에 떠 있다 (쉬는 중) · p 는 꺼짐
  for (const [i, id] of ['a', 'b', 'c'].entries()) {
    const pid = 11 + i;
    w.state.slots[id] = { wrapperPid: pid + 100, wrapperStart: `13440000000000${pid + 100}`, claudePid: pid, sessionId: uuid(), launchedSpec: { modelKey: 'fable', model: 'fable', effort: null, autocompact: { enabled: true, window: 'auto' } } };
    sessionFile(w.home, { pid, sessionId: w.state.slots[id].sessionId, cwd: path.join(w.ws, id), status: 'idle', startedAt: Date.parse('2026-11-11T00:00:00Z'), procStart: `13440000000000${pid}` });
  }
  const api = makeApi({ cfg: w.cfg, monitor: w.mon, events: w.events, getSlots: () => w.mon.slots, token: 'x'.repeat(64) });
  const post = (p, body) => api.post[p]({ req: { method: 'POST', headers: { 'content-type': 'application/json', 'x-csm-request': '1', origin: `http://${HOST}`, host: HOST } }, readBody: async () => body });
  return { ...w, api, post, saved: () => readJson(path.join(w.cfg.dataDir, 'slots.json'), { slots: [] }).slots };
}

test('범위 (slots.js): 없으면 전체 · 글자 = 그 묶음 · { ids } = 고른 세션들 (슬롯 순서대로 · 모르는 것은 뺀다) — 하나도 없으면 null', () => {
  const slots = [{ id: 'a', group: 'g' }, { id: 'b' }, { id: 'c', group: 'g' }];
  assert.equal(scopeSlots(slots, undefined), slots);
  assert.deepEqual(scopeSlots(slots, 'g').map((s) => s.id), ['a', 'c']);
  assert.deepEqual(scopeSlots(slots, { ids: ['c', 'b', 'zz'] }).map((s) => s.id), ['b', 'c']);
  assert.equal(scopeSlots(slots, { ids: ['zz'] }), null);
  assert.equal(scopeSlots(slots, { ids: 'a' }), null);
  assert.equal(scopeSlots(slots, 'nope'), null);
  assert.deepEqual([scopeLabel(undefined), scopeLabel('g'), scopeLabel({ ids: ['a'] })], ['전체', 'g', '선택']);
  assert.deepEqual([scopeError('g'), scopeError({ ids: [] })], ['group', 'slots']);
});

test('고른 세션들만: 설정 · 재시작 · 끄기 · 켜기 · 작업 명령 — 나머지는 그대로 · 로그의 머리는 「선택」', async (t) => {
  const w = world(t);
  await w.mon.tick();
  const ids = ['a', 'c'];
  // 설정: 세션 일부만이라 그 세션들에 따로 정한다 (모드는 그대로 · 묶음과 같다 · SPEC 7.2)
  const set = await w.post('/api/slots/settings', { effort: 'high', ids, confirm: true });
  assert.deepEqual(set.changed, ids);
  assert.deepEqual(w.saved().map((s) => s.effort), ['high', 'auto', 'high', 'auto']);
  // 재시작: 고른 것 가운데 떠 있는 것만
  const re = await w.post('/api/slots/restart', { ids: ['c', 'p'], when: 'now', confirm: true });
  assert.deepEqual(re.queued, ['c']);
  // 작업 명령
  const cmd = await w.post('/api/command', { cmd: 'resume', ids: ['a'], confirm: true });
  assert.deepEqual([...cmd.done, ...cmd.failed], ['a'], 'a 에만 보낸다 (탭 확인은 이 시험의 가짜 프로세스로는 통과하지 않아 안 된 쪽에 든다)');
  assert.ok(w.events.read({ limit: 10 }).every((e) => !/재개/.test(e.action) || e.slot === 'a'));
  // 끄기 → 켜기
  const off = await w.post('/api/slots/off', { ids: ['a', 'b'], confirm: true });
  assert.deepEqual(off.done.sort(), ['a', 'b']);
  assert.deepEqual(w.saved().map((s) => !!s.parked), [true, true, false, false]);
  const acts = w.events.read({ limit: 20 }).map((e) => e.action);
  for (const a of ['선택 설정', '선택 재시작', '선택 끄기']) assert.ok(acts.includes(a), `${a} — ${acts.join(' / ')}`);
});

test('값 검사 (API): 세션 id 의 목록만 · 겹치면 안 된다 · 묶음과 같이 줄 수 없다 (400 ids) — 모르는 세션뿐이면 404', async (t) => {
  const w = world(t);
  await w.mon.tick();
  for (const ids of [[], 'a', ['a', 'a'], ['a', 7], ['../x'], ['a'.repeat(41)]]) {
    const r = await w.post('/api/slots/restart', { ids, confirm: true });
    assert.deepEqual([r.status, r.body.error], [400, 'ids'], JSON.stringify(ids));
  }
  assert.equal((await w.post('/api/slots/off', { ids: ['a'], group: 'g', confirm: true })).body.error, 'ids');
  assert.equal((await w.post('/api/slots/on', { ids: ['a'] })).body.error, 'confirm', '고른 세션들도 확인 창을 거친다');
  const none = await w.post('/api/slots/restart', { ids: ['nope'], confirm: true });
  assert.deepEqual([none.status, none.body.error], [404, 'slots']);
  assert.equal((await w.post('/api/command', { cmd: 'resume', ids: ['nope'], confirm: true })).body.error, 'slots');
  assert.equal((await w.post('/api/slots/settings', { effort: 'high', ids: ['nope'], confirm: true })).body.error, 'slots');
  assert.deepEqual(w.calls.kills, []);
});

/* ───── 화면 ───── */

const WEB = path.join(__dirname, '..', 'web', 'js');
const els = new Map();
const fakeEl = () => ({ innerHTML: '', textContent: '', className: '', dataset: {}, classList: { add() {}, remove() {}, toggle() {} }, querySelector: () => null, querySelectorAll: () => [], focus() {}, getAttribute: () => null, setAttribute() {}, removeAttribute() {} });
const elOf = (id) => (els.has(id) ? els.get(id) : els.set(id, fakeEl()).get(id));
const handlers = {};
const posts = [];
let S, AS, M, SC;
let phone = false;
test.before(async () => {
  const warn = process.emitWarning;
  process.emitWarning = (w, ...rest) => (/Module type of .*web[\\/]js/.test(String(w)) ? undefined : warn.call(process, w, ...rest));
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => null, setItem() {}, removeItem() {} } });
  globalThis.window = globalThis;
  globalThis.hqIcon = (n) => `<i class="hqi i-${n}"></i>`;
  globalThis.matchMedia = () => ({ matches: phone, addEventListener() {} });
  globalThis.addEventListener = () => {};
  globalThis.scrollTo = () => {};
  globalThis.location = { hash: '#sessions', href: '' };
  globalThis.history = { replaceState() {}, pushState() {}, back() {} };
  globalThis.document = { getElementById: elOf, documentElement: fakeEl(), activeElement: null, hidden: false, contains: () => false, querySelector: () => null, querySelectorAll: () => [], addEventListener: (type, fn) => (handlers[type] = (handlers[type] || []).concat(fn)) };
  globalThis.fetch = async (url, o = {}) => {
    if (o.method === 'POST') posts.push({ url, body: JSON.parse(o.body) });
    const body = o.method === 'POST' ? { ok: true } : url.startsWith('api/status') ? S.data.status : { events: [] };
    return { ok: true, status: 200, json: async () => body };
  };
  const load = (f) => import(pathToFileURL(path.join(WEB, f)).href);
  S = await load('state.js');
  AS = await load('actions-slots.js');
  M = await load('screens/menus.js');
  SC = await load('screens/sessions.js');
  (await load('events.js')).bindEvents();
  (await load('hold.js')).bindHold();
});
test.beforeEach(() => {
  if (!S) return;
  Object.assign(S.ui, { layer: null, menu: null, group: null, picking: false, picks: [], held: false, pulling: false, tab: 'sessions' });
  S.data.status = fx.status();
  posts.length = 0;
});
const click = (dataset) => handlers.click.forEach((fn) => fn({ target: { dataset: {}, closest: (sel) => (sel.includes('[data-act]') ? { dataset, closest: () => null } : null) }, preventDefault() {} }));
const inLayer = (dataset) => handlers.click.forEach((fn) => fn({ target: { dataset: {}, closest: (sel) => (sel.includes('[data-act]') ? { dataset, closest: (s) => (s === '#layer' ? {} : null) } : null) }, preventDefault() {} }));
const tick = () => new Promise((r) => setImmediate(r));

test('화면 (PC): 「선택」 → 줄을 눌러 고른다 (줄 앞에 고름 칸) → 「전체」 단추가 「선택 n」 → 「취소」', () => {
  phone = false;
  let html = SC.sessionsScreen(false);
  assert.match(html, /data-act="pick-mode">선택<\/button>/, '머리에 「선택」');
  assert.ok(!/class="pk/.test(html), '평소에는 고름 칸이 없다');
  click({ act: 'pick-mode' });
  assert.equal(S.ui.picking, true);
  html = SC.sessionsScreen(false);
  assert.match(html, /<button type="button" class="btn sm ghost" data-act="pick-mode">취소<\/button>/, '고르는 중의 머리 = 취소 (강조 없는 단추 — 눌러야 하는 확정이 아니다)');
  const n = S.data.status.slots.length;
  assert.equal((html.match(/data-act="pick-toggle"/g) || []).length, n, '모든 줄이 고르는 줄');
  assert.equal((html.match(/<span class="pk">/g) || []).length, n);
  assert.ok(!/data-id="\*"/.test(html), '고른 것이 없으면 메뉴 단추를 숨긴다 (할 수 없는 동작)');
  assert.ok(!/data-tab="folders"/.test(html), '고르는 중에는 추가를 숨긴다');
  const [x, y] = S.data.status.slots;
  click({ act: 'pick-toggle', id: x.id });
  click({ act: 'pick-toggle', id: y.id });
  click({ act: 'pick-toggle', id: 'no-such' });
  assert.deepEqual(S.ui.picks, [x.id, y.id]);
  html = SC.sessionsScreen(false);
  assert.equal((html.match(/<span class="pk on">/g) || []).length, 2);
  assert.match(html, /data-id="\*"[^>]*>(<i[^>]*><\/i>)?선택 2</, '메뉴 단추 = 선택 2');
  click({ act: 'pick-toggle', id: x.id });
  assert.deepEqual(S.ui.picks, [y.id], '다시 누르면 푼다');
  click({ act: 'pick-toggle', id: y.id });
  assert.deepEqual([S.ui.picking, S.ui.picks], [true, []], 'PC 는 다 풀어도 고르는 중이다 (단추로 들어왔다)');
  click({ act: 'pick-mode' });
  assert.deepEqual([S.ui.picking, S.ui.picks], [false, []], '취소 — 고른 것을 비운다');
});

/* ───── 폰: 줄을 길게 눌러 고르기 (사용자 요청 2026-12-05 「폰은 선택 버튼 대신 길게 누르고 있으면 선택으로 변하게」) ───── */

/** 폰의 세션 줄 (평소 = 상세를 여는 줄) */
/** 처음 누른 줄에 단 듣는 함수 (touchmove · touchend · touchcancel — hold.js 가 그 줄에 직접 단다: 터치의 움직임은 그 줄로만 온다) */
const onTouched = {};
const rowEl = (id) => ({ dataset: { act: S.ui.picking ? 'pick-toggle' : 'sheet', id }, closest: () => null, addEventListener: (type, fn) => (onTouched[type] = fn) });
const onRow = (id) => ({ dataset: {}, closest: (sel) => (sel.includes('.srow') || sel.includes('[data-act]') ? rowEl(id) : null) });
/** 손가락이 (x, y) 로 움직였다 (처음 누른 줄로 온다) → 본문이 밀리는 것을 막았나 */
function touchMove(y, x = 100) {
  let prevented = false;
  onTouched.touchmove({ cancelable: true, preventDefault: () => (prevented = true), touches: [{ clientX: x, clientY: y }] });
  return prevented;
}
/** 화면의 줄들 (끌어 고르기가 손가락 밑의 줄을 찾는다): 줄 n 은 y = 300 + 50n 부터 46 높이 */
const ROW_Y = 300;
const rowsOnScreen = () => S.viewSlots().map((v, i) => ({ dataset: { id: v.id }, getBoundingClientRect: () => ({ top: ROW_Y + i * 50, bottom: ROW_Y + i * 50 + 46 }) }));
const midOf = (i) => ROW_Y + i * 50 + 23;
/** 손가락 · 마우스 (pointerdown · pointermove · pointerup · pointercancel · contextmenu · click) → 기본 동작을 막았나 */
function fire(type, o = {}) {
  let prevented = false;
  const e = { pointerType: 'touch', isPrimary: true, button: 0, clientX: 100, clientY: 300, preventDefault: () => (prevented = true), ...o };
  (handlers[type] || []).forEach((fn) => fn(e));
  return prevented;
}
/** 시간은 가짜 시계로 보낸다 (길게 누름 0.45초를 실제로 기다리지 않는다) */
const clock = (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  return (ms) => t.mock.timers.tick(ms);
};

test('폰: 머리에 「선택」이 없다 — 줄을 길게 누르면 그 줄을 고른 채 고르기 · 손을 뗄 때의 누름은 삼킨다 · 마지막 하나를 풀면 끝난다', (t) => {
  const wait = clock(t);
  phone = true;
  try {
    const [x, y] = S.data.status.slots;
    let html = SC.sessionsScreen(true);
    assert.ok(!/data-act="pick-mode"/.test(html), '폰 머리에는 「선택」이 없다');
    // 추가는 카드 머리가 아니라 위 띠 끝 (hyper_hq v3 주 추가 · 2026-12-07)
    assert.ok(!/data-tab="folders"/.test(html));
    assert.match(SC.topAdd(true), /data-tab="folders"/);
    // 누르고 있는다 → 0.45초 뒤 고르기 (그 전에는 아니다)
    fire('pointerdown', { target: onRow(x.id) });
    wait(200);
    assert.equal(S.ui.picking, false, '아직 길게 누른 것이 아니다');
    wait(330);
    assert.deepEqual([S.ui.picking, S.ui.picks, S.ui.layer], [true, [x.id], null], '그 줄을 고른 채 · 상세는 안 열린다');
    html = SC.sessionsScreen(true);
    assert.match(html, /data-act="pick-mode">취소<\/button>/, '고르는 중의 머리 = 취소');
    assert.match(html, /data-id="\*"[^>]*>(<i[^>]*><\/i>)?선택 1</, '+ 선택 1');
    assert.equal(SC.topAdd(true), '', '고르는 중에는 추가를 숨긴다');
    assert.equal((html.match(/<span class="pk on">/g) || []).length, 1);
    // 손을 뗀다: 바로 뒤의 누름은 삼킨다 (방금 고른 줄이 도로 풀리지 않게)
    fire('pointerup');
    assert.equal(fire('contextmenu', { target: onRow(x.id) }), true, '그 손가락의 누름 메뉴도 막는다 (Windows 의 터치는 손을 뗄 때 온다)');
    assert.equal(fire('click', { target: onRow(x.id) }), true);
    assert.deepEqual([S.ui.picking, S.ui.picks], [true, [x.id]]);
    // 그다음부터는 줄을 눌러 고르고 푼다
    click({ act: 'pick-toggle', id: y.id });
    assert.deepEqual(S.ui.picks, [x.id, y.id]);
    click({ act: 'pick-toggle', id: x.id });
    click({ act: 'pick-toggle', id: y.id });
    assert.deepEqual([S.ui.picking, S.ui.picks], [false, []], '폰은 마지막 하나를 풀면 고르기가 끝난다');
    // 「취소」로도 끝낸다
    fire('pointerdown', { target: onRow(y.id) });
    assert.equal(fire('contextmenu', { target: onRow(y.id) }), true, '브라우저가 길게 누름을 먼저 알리면 그때 들어간다 · 누름 메뉴는 막는다');
    assert.deepEqual([S.ui.picking, S.ui.picks], [true, [y.id]]);
    fire('pointerup');
    wait(330);
    assert.equal(S.ui.held, false, '삼키는 것은 손을 뗀 바로 뒤뿐이다');
    click({ act: 'pick-mode' });
    assert.deepEqual([S.ui.picking, S.ui.picks], [false, []]);
  } finally {
    phone = false;
  }
});

test('폰: 길게 누름이 아닌 것 — 움직임(밀기) · 일찍 뗌 · 당겨서 새로 읽는 중 · 오른쪽 단추 · 창이 열림 · 세션 하나 · 조작 권한 없음 · PC', (t) => {
  const wait = clock(t);
  phone = true;
  try {
    const [x] = S.data.status.slots;
    const held = (down = {}, between = () => {}) => {
      Object.assign(S.ui, { picking: false, picks: [], held: false });
      fire('pointerdown', { target: onRow(x.id), ...down });
      between();
      wait(500);
      fire('pointerup');
      return S.ui.picking;
    };
    assert.equal(held({}, () => fire('pointermove', { clientX: 100, clientY: 306 })), true, '손끝이 조금 떨리는 것은 괜찮다 (8px 까지)');
    assert.equal(held({}, () => fire('pointermove', { clientX: 100, clientY: 312 })), false, '움직이면 밀기다');
    assert.equal(held({}, () => fire('pointercancel')), false, '브라우저가 밀기로 가져갔다');
    assert.equal(held({}, () => fire('pointerup')), false, '일찍 떼면 보통 누름이다');
    assert.equal(fire('click', { target: onRow(x.id) }), false, '그 누름은 삼키지 않는다');
    assert.equal(S.ui.layer && S.ui.layer.kind, 'sheet', '상세가 열린다');
    assert.equal(held(), false, '창이 열려 있으면 아니다');
    S.ui.layer = null;
    assert.equal(held({}, () => (S.ui.pulling = true)), false, '당겨서 새로 읽는 중이면 당기기다');
    S.ui.pulling = false;
    assert.equal(held({ pointerType: 'mouse', button: 2 }), false, '오른쪽 단추');
    assert.equal(fire('contextmenu', { target: onRow(x.id) }), false, '그때의 누름 메뉴는 막지 않는다');
    assert.equal(held({ isPrimary: false }), false, '둘째 손가락');
    assert.equal(held({ target: { dataset: {}, closest: () => null } }), false, '세션 줄이 아닌 곳');
    const all = S.data.status.slots;
    S.data.status.slots = all.slice(0, 1);
    assert.equal(held(), false, '세션이 하나면 고를 것이 없다');
    S.data.status.slots = all;
    S.data.status.caps.actions = false;
    assert.equal(held(), false, '조작할 수 없으면 아니다');
    S.data.status.caps.actions = true;
    S.ui.tab = 'log';
    assert.equal(held(), false, '세션 화면에서만');
    S.ui.tab = 'sessions';
    phone = false;
    assert.equal(held(), false, 'PC 는 머리의 「선택」으로');
    phone = true;
    assert.equal(held({ pointerType: 'mouse' }), true, '좁은 창의 마우스 왼쪽 단추도 된다 (폰 화면에는 단추가 없다)');
  } finally {
    phone = false;
    S.ui.pulling = false;
  }
});

test('폰: 길게 눌러 들어갈 때 손끝 알림 — 앱이 주면 부른다 (csmApp.haptic · 앱 v1.2.5 ~) · 없으면 그만 · 당기기는 그 손가락으로 안 한다', () => {
  phone = true;
  const fs = require('node:fs');
  try {
    const [x, y] = S.data.status.slots;
    let n = 0;
    globalThis.csmApp = { state: () => '{}', haptic: () => n++ };
    fire('pointerdown', { target: onRow(x.id) });
    fire('contextmenu', { target: onRow(x.id) });
    assert.deepEqual([S.ui.picks, n], [[x.id], 1]);
    fire('contextmenu', { target: onRow(x.id) });
    assert.equal(n, 1, '한 번만');
    Object.assign(S.ui, { picking: false, picks: [] });
    globalThis.csmApp = { state: () => '{}' }; // 앱 v1.2.4 까지
    fire('pointerdown', { target: onRow(y.id) });
    fire('contextmenu', { target: onRow(y.id) });
    assert.deepEqual(S.ui.picks, [y.id]);
    // 다른 파일에 걸친 약속
    assert.match(fs.readFileSync(path.join(WEB, 'pull.js'), 'utf8'), /if \(ui\.held\) return void \(y0 = null\);/, '길게 눌러 들어간 손가락으로는 당기지 않는다');
    assert.match(fs.readFileSync(path.join(WEB, '..', 'app.css'), 'utf8'), /\.srow \{[^}]*user-select: none;[^}]*-webkit-touch-callout: none;/, '줄의 글자 고르기 · 누름 메뉴를 막는다');
    const java = fs.readFileSync(path.join(__dirname, '..', 'android', 'app', 'src', 'main', 'java', 'io', 'github', 'gazuua', 'csm', 'MainActivity.java'), 'utf8');
    assert.match(java, /@JavascriptInterface\s+public void haptic\(\) \{\s+runOnUiThread\(\(\) -> web\.performHapticFeedback\(HapticFeedbackConstants\.LONG_PRESS\)\);/, '앱: 기기의 터치 진동 설정대로 (권한이 필요 없다)');
  } finally {
    delete globalThis.csmApp;
    phone = false;
  }
});

test('화면: 고르는 중의 「전체」 메뉴는 고른 세션만 다룬다 — 대상 수 · 보내는 범위 { ids } · 탭 작업(교체 · 다시 만들기)은 없다 · 고른 세션들로 새 묶음', async () => {
  const run = S.data.status.slots.filter((v) => v.running && v.wrapper);
  assert.ok(run.length >= 3, '꾸민 데이터에 떠 있는 세션 셋 이상');
  const all = M.restartTargets().length;
  click({ act: 'pick-mode' });
  click({ act: 'pick-toggle', id: run[0].id });
  click({ act: 'pick-toggle', id: run[2].id });
  assert.deepEqual(S.scopeSlots().map((v) => v.id), [run[0].id, run[2].id], '슬롯 순서대로');
  assert.deepEqual([S.scopeLabel(), S.scopeBody()], ['선택 2', { ids: [run[0].id, run[2].id] }]);
  assert.equal(S.viewSlots().length, S.data.status.slots.length, '목록은 그대로 다 보인다');
  assert.equal(M.restartTargets().length, 2);
  assert.ok(all > 2);
  const menu = M.bulkMenuBody();
  assert.ok(!/data-act="(cutover|recreate)/.test(menu), '탭 작업은 모든 세션을 볼 때만');
  assert.match(menu, /data-act="all-restart"[^>]*>.*?<span class="mm-n num">2<\/span>/s);
  assert.match(menu, /data-act="group-new"/);
  // 재시작을 눌러 확인 → 고른 세션만 보낸다
  click({ act: 'all-restart', id: '*' });
  assert.match(S.ui.layer.title, /^선택 2 재시작$/);
  inLayer({ act: 'ok' });
  await tick();
  await tick();
  const sent = posts.find((p) => p.url === 'api/slots/restart');
  assert.deepEqual(sent.body.ids, [run[0].id, run[2].id]);
  assert.equal(sent.body.group, undefined);
  assert.equal(S.ui.picking, true, '보낸 뒤에도 고른 채다 (이어서 다른 동작) — 「취소」로 끝낸다');
  // 새 묶음은 고른 세션들로 연다
  S.ui.layer = null;
  click({ act: 'group-new', id: '*' });
  assert.deepEqual(S.ui.layer.form.members, [run[0].id, run[2].id]);
});

test('화면: 묶음을 보면서 고르면 그 묶음 안에서만 · 화면을 옮기면 고르기가 끝난다 · Esc = 취소', async () => {
  const [a, b, c] = S.data.status.slots;
  a.group = 'g';
  b.group = 'g';
  S.ui.group = 'g';
  AS.setPicking(true);
  AS.togglePick(a.id);
  S.ui.picks.push(c.id); // 묶음 밖의 세션 (묶음을 바꾸기 전에 고른 것)
  assert.deepEqual(S.scopeSlots().map((v) => v.id), [a.id], '보이는 세션 가운데 고른 것만');
  assert.deepEqual(S.scopeBody(), { ids: [a.id] });
  handlers.keydown.forEach((fn) => fn({ key: 'Escape', target: { dataset: {}, tagName: 'DIV' }, preventDefault() {} }));
  assert.equal(S.ui.picking, false);
  AS.setPicking(true);
  const nav = await import(pathToFileURL(path.join(WEB, 'nav.js')).href);
  nav.setTab('log');
  assert.deepEqual([S.ui.picking, S.ui.picks], [false, []]);
  assert.deepEqual(S.scopeBody(), { group: 'g' }, '고르지 않을 때는 전과 같다 (묶음 · 전체)');
});

/* ───── 폰: 길게 누른 손가락으로 끌어 더 고르기 (사용자 요청 2026-12-05 「폰은 드래그로 다중선택 가능하게」) ───── */

test('끌어 고르기 (dragPick): 처음 누른 줄부터 손가락 밑의 줄까지 · 위로도 · 되돌아오면 도로 풀린다 · 끌기 전에 고른 것은 그대로 · 보이는 순서대로', () => {
  const ids = S.data.status.slots.map((v) => v.id);
  AS.holdPick(ids[2]);
  assert.deepEqual([S.ui.picking, S.ui.picks], [true, [ids[2]]]);
  AS.dragPick(ids[2], ids[5], []);
  assert.deepEqual(S.ui.picks, ids.slice(2, 6), '아래로 넷');
  AS.dragPick(ids[2], ids[3], []);
  assert.deepEqual(S.ui.picks, ids.slice(2, 4), '되돌아오면 지나쳤던 줄은 풀린다');
  AS.dragPick(ids[2], ids[0], []);
  assert.deepEqual(S.ui.picks, ids.slice(0, 3), '처음 누른 줄을 넘어 위로');
  AS.dragPick(ids[2], ids[2], []);
  assert.deepEqual(S.ui.picks, [ids[2]]);
  // 끌기 전에 골라 둔 것은 그대로 (그 사이에 들어도 한 번만)
  AS.dragPick(ids[4], ids[6], [ids[0], ids[5]]);
  assert.deepEqual([...S.ui.picks].sort(), [ids[0], ids[4], ids[5], ids[6]].sort());
  AS.dragPick(ids[4], ids[4], [ids[0], ids[5]]);
  assert.deepEqual([...S.ui.picks].sort(), [ids[0], ids[4], ids[5]].sort(), '되돌아와도 전에 고른 것은 남는다');
  AS.dragPick(ids[4], 'no-such', [ids[0]]);
  assert.deepEqual([...S.ui.picks].sort(), [ids[0], ids[4], ids[5]].sort(), '모르는 줄이면 그대로');
  // 고르는 중에 다시 길게 누르면 그 줄을 더 고른다 (풀지 않는다)
  AS.holdPick(ids[0]);
  AS.holdPick(ids[7]);
  assert.deepEqual([...S.ui.picks].sort(), [ids[0], ids[4], ids[5], ids[7]].sort());
  // 묶음을 보고 있으면 그 묶음의 줄 사이만
  AS.setPicking(false);
  for (const i of [1, 3, 5]) S.data.status.slots[i].group = 'g';
  S.ui.group = 'g';
  AS.holdPick(ids[1]);
  AS.dragPick(ids[1], ids[5], []);
  assert.deepEqual(S.ui.picks, [ids[1], ids[3], ids[5]]);
  AS.setPicking(false);
  AS.dragPick(ids[1], ids[5], []);
  assert.deepEqual([S.ui.picking, S.ui.picks], [false, []], '고르는 중이 아니면 아무것도 안 한다');
});

test('폰: 길게 누른 손가락을 떼지 않고 끌면 지나간 줄까지 고른다 — 그동안 본문은 밀리지 않는다 · 길게 누르기 전의 움직임은 그대로 둔다 (밀기) · 손을 떼면 끝', (t) => {
  const wait = clock(t);
  phone = true;
  const qsa = document.querySelectorAll;
  document.querySelectorAll = (sel) => (sel.includes('.srow') ? rowsOnScreen() : []);
  try {
    const ids = S.data.status.slots.map((v) => v.id);
    fire('pointerdown', { target: onRow(ids[1]), clientY: midOf(1) });
    assert.equal(touchMove(midOf(1) + 3), false, '길게 누르기 전: 막지 않는다 (밀기는 브라우저의 일)');
    assert.equal(S.ui.picking, false);
    wait(500);
    assert.deepEqual(S.ui.picks, [ids[1]], '길게 눌러 들어감');
    assert.equal(touchMove(midOf(3)), true, '끄는 동안에는 본문이 밀리지 않게 막는다');
    assert.deepEqual(S.ui.picks, ids.slice(1, 4), '지나간 줄까지');
    touchMove(midOf(4) + 20);
    assert.deepEqual(S.ui.picks, ids.slice(1, 5));
    touchMove(midOf(2));
    assert.deepEqual(S.ui.picks, ids.slice(1, 3), '되돌아오면 풀린다');
    touchMove(ROW_Y - 200);
    assert.deepEqual(S.ui.picks, ids.slice(0, 2), '줄들 위로 나가면 첫 줄까지');
    touchMove(ROW_Y + 5000);
    assert.deepEqual(S.ui.picks, ids.slice(1), '아래로 나가면 끝 줄까지');
    touchMove(midOf(2));
    onTouched.touchend();
    assert.equal(touchMove(midOf(6)), false, '손을 뗀 뒤에는 아니다');
    assert.deepEqual([S.ui.picking, S.ui.picks], [true, ids.slice(1, 3)], '고른 것은 남는다');
    assert.equal(fire('click', { target: onRow(ids[2]) }), true, '뗄 때의 누름은 삼킨다');
    wait(330);
    // 고르는 중에 다시 길게 눌러 끈다: 그때까지 고른 것은 그대로 · 짧게 누르는 것은 전처럼 하나씩
    click({ act: 'pick-toggle', id: ids[1] });
    assert.deepEqual(S.ui.picks, [ids[2]]);
    fire('pointerdown', { target: onRow(ids[5]), clientY: midOf(5) });
    wait(500);
    assert.deepEqual([...S.ui.picks].sort(), [ids[2], ids[5]].sort());
    touchMove(midOf(7));
    assert.deepEqual([...S.ui.picks].sort(), [ids[2], ids[5], ids[6], ids[7]].sort());
    fire('pointerup');
    // 마우스 (좁은 창): 누른 채 움직이면 같다
    AS.setPicking(false);
    wait(330);
    fire('pointerdown', { target: onRow(ids[0]), clientY: midOf(0), pointerType: 'mouse' });
    wait(500);
    fire('pointermove', { pointerType: 'mouse', clientY: midOf(2) });
    assert.deepEqual(S.ui.picks, ids.slice(0, 3));
    fire('pointerup', { pointerType: 'mouse' });
    fire('pointermove', { pointerType: 'mouse', clientY: midOf(6) });
    assert.deepEqual(S.ui.picks, ids.slice(0, 3), '단추를 뗀 뒤의 움직임은 아니다');
  } finally {
    document.querySelectorAll = qsa;
    phone = false;
  }
});

test('폰: 끌어 고르다 본문의 끝에 닿으면 본문이 밀린다 — 끝에 가까울수록 빨리 · 더 밀 데가 없으면 멈춘다', (t) => {
  const wait = clock(t);
  phone = true;
  const qsa = document.querySelectorAll;
  const scr = elOf('scr');
  const frames = (n) => { for (let i = 0; i < n; i++) wait(16); }; // 본문 밀기는 한 장(16ms)에 한 번 — 가짜 시계는 한 번에 한 장씩 보낸다
  // 본문: 화면의 100 ~ 700 · 내용 1,000 (400 까지 밀 수 있다) · 줄은 밀린 만큼 올라간다
  Object.assign(scr, { scrollTop: 0, clientHeight: 600, scrollHeight: 1000, getBoundingClientRect: () => ({ top: 100, bottom: 700 }) });
  document.querySelectorAll = (sel) => (sel.includes('.srow') ? S.viewSlots().map((v, i) => ({ dataset: { id: v.id }, getBoundingClientRect: () => ({ top: ROW_Y + i * 100 - scr.scrollTop, bottom: ROW_Y + i * 100 + 96 - scr.scrollTop }) })) : []);
  try {
    const ids = S.data.status.slots.map((v) => v.id);
    fire('pointerdown', { target: onRow(ids[0]), clientY: 340 });
    wait(500);
    touchMove(500);
    frames(6);
    assert.deepEqual([scr.scrollTop, S.ui.picks], [0, ids.slice(0, 3)], '가운데서는 밀리지 않는다');
    touchMove(690); // 아래 끝에서 10px
    const at = S.ui.picks.length;
    frames(10);
    assert.equal(scr.scrollTop, 100, '열 장에 100 (끝에서 10px = 한 장에 10)');
    assert.ok(S.ui.picks.length > at, '밀린 만큼 더 고른다 (손가락은 그대로)');
    frames(60);
    assert.equal(scr.scrollTop, 400, '끝까지 밀면 멈춘다');
    touchMove(110); // 위 끝
    frames(10);
    assert.equal(scr.scrollTop, 300, '위 끝에서는 위로');
    onTouched.touchend();
    const y = scr.scrollTop;
    frames(20);
    assert.equal(scr.scrollTop, y, '손을 떼면 멈춘다');
  } finally {
    document.querySelectorAll = qsa;
    delete scr.getBoundingClientRect;
    phone = false;
  }
});
