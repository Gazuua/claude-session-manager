'use strict';
/* 여러 세션을 골라 그 세션들만 (SPEC 12.8 · 사용자 요청 2026-12-04 「세션 여러 개 선택해서 선택 세션들만 조작」)
 *   서버: 「전체」 동작(설정 · 재시작 · 압축 · 켜기 · 끄기 · 작업 명령)의 범위 = 전체 · 묶음 하나 · 고른 세션들 { ids } (slots.js scopeSlots · server/api.js scopeOf)
 *   화면: 머리의 「선택」 → 줄을 눌러 고른다 → 「전체」 메뉴가 「선택 n」 — 눌러 보는 것은 가짜 문서 위에서 (test/web-actions.test.js 와 같은 방식) */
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
});
test.beforeEach(() => {
  if (!S) return;
  Object.assign(S.ui, { layer: null, menu: null, group: null, picking: false, picks: [], tab: 'sessions' });
  S.data.status = fx.status();
  posts.length = 0;
});
const click = (dataset) => handlers.click.forEach((fn) => fn({ target: { dataset: {}, closest: (sel) => (sel.includes('[data-act]') ? { dataset, closest: () => null } : null) }, preventDefault() {} }));
const inLayer = (dataset) => handlers.click.forEach((fn) => fn({ target: { dataset: {}, closest: (sel) => (sel.includes('[data-act]') ? { dataset, closest: (s) => (s === '#layer' ? {} : null) } : null) }, preventDefault() {} }));
const tick = () => new Promise((r) => setImmediate(r));

test('화면: 「선택」 → 줄을 눌러 고른다 (줄 앞에 고름 칸) → 「전체」 단추가 「선택 n」 → 「완료」 — 폰 · PC 같은 동작', () => {
  for (const ph of [true, false]) {
    phone = ph;
    Object.assign(S.ui, { picking: false, picks: [] });
    let html = SC.sessionsScreen(ph);
    assert.match(html, /data-act="pick-mode">선택<\/button>/, '머리에 「선택」');
    assert.ok(!/class="pk/.test(html), '평소에는 고름 칸이 없다');
    click({ act: 'pick-mode' });
    assert.equal(S.ui.picking, true);
    html = SC.sessionsScreen(ph);
    assert.match(html, /data-act="pick-mode"><i class="hqi i-check"><\/i>완료<\/button>/);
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
    html = SC.sessionsScreen(ph);
    assert.equal((html.match(/<span class="pk on">/g) || []).length, 2);
    assert.match(html, /data-id="\*"[^>]*>(<i[^>]*><\/i>)?선택 2</, '메뉴 단추 = 선택 2');
    click({ act: 'pick-toggle', id: x.id });
    assert.deepEqual(S.ui.picks, [y.id], '다시 누르면 푼다');
    click({ act: 'pick-mode' });
    assert.deepEqual([S.ui.picking, S.ui.picks], [false, []], '완료 — 고른 것을 비운다');
  }
  phone = false;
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
  assert.equal(S.ui.picking, true, '보낸 뒤에도 고른 채다 (이어서 다른 동작) — 「완료」로 끝낸다');
  // 새 묶음은 고른 세션들로 연다
  S.ui.layer = null;
  click({ act: 'group-new', id: '*' });
  assert.deepEqual(S.ui.layer.form.members, [run[0].id, run[2].id]);
});

test('화면: 묶음을 보면서 고르면 그 묶음 안에서만 · 화면을 옮기면 고르기가 끝난다 · Esc = 완료', async () => {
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
