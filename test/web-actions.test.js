'use strict';
/* 화면 동작 (web/js/actions.js · actions-slots.js · events.js · screens/menus.js · detail.js): 브라우저 없이 화면 모듈을 그대로 불러 눌러 본다
 * 문서 · fetch 는 가짜 (보낸 것은 posts 에 · 답은 reply 로 정한다) · 데이터는 화면 비교 도구의 꾸민 상태(tools/ui-compare/fixture.js)
 * 코드 리뷰 2026-12-02 (web-actions 갈래)에서 고친 것을 지킨다 — 발견 번호는 시험 이름에 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const fx = require('../tools/ui-compare/fixture.js');

const WEB = path.join(__dirname, '..', 'web', 'js');

/* ───── 가짜 브라우저 ───── */
const els = new Map();
const fakeEl = () => ({ innerHTML: '', textContent: '', className: '', dataset: {}, classList: { add() {}, remove() {}, toggle() {} }, querySelector: () => null, querySelectorAll: () => [], focus() {} });
const elOf = (id) => {
  if (!els.has(id)) els.set(id, fakeEl());
  return els.get(id);
};
const handlers = {};
// 화면 모듈은 package.json 의 type 없이 ES 모듈로 읽힌다 — 그 알림만 끈다 (다른 경고는 그대로)
const warn = process.emitWarning;
process.emitWarning = (w, ...rest) => (/Module type of .*web[\/]js/.test(String(w)) ? undefined : warn.call(process, w, ...rest));
const store = new Map();
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) } });
globalThis.window = globalThis;
globalThis.hqIcon = (n) => `<i class="hqi i-${n}"></i>`;
globalThis.matchMedia = () => ({ matches: false, addEventListener() {} }); // PC 폭
globalThis.addEventListener = () => {};
globalThis.location = { hash: '#sessions', href: '' };
globalThis.document = {
  getElementById: elOf,
  documentElement: fakeEl(),
  activeElement: null,
  hidden: false,
  contains: () => false,
  querySelector: () => null,
  querySelectorAll: () => [],
  addEventListener: (type, fn) => (handlers[type] = (handlers[type] || []).concat(fn)),
};
const posts = [];
let reply = () => ({ status: 200, body: { ok: true } });
let S = null; // state.js (data · ui)
globalThis.fetch = async (url, o = {}) => {
  let r;
  if (o.method === 'POST') {
    posts.push({ url, body: JSON.parse(o.body) });
    r = await reply(url, JSON.parse(o.body));
  } else r = { status: 200, body: url.startsWith('api/status') ? S.data.status : { events: [] } };
  return { ok: r.status < 400, status: r.status, json: async () => r.body };
};

let A, AS, M, D, F;
const load = (f) => import(pathToFileURL(path.join(WEB, f)).href);
test.before(async () => {
  S = await load('state.js');
  A = await load('actions.js');
  AS = await load('actions-slots.js');
  M = await load('screens/menus.js');
  D = await load('screens/detail.js');
  F = await load('frame.js');
  (await load('events.js')).bindEvents();
});
test.beforeEach(() => {
  S.ui.layer = null;
  S.ui.menu = null;
  S.ui.group = null;
  S.data.status = fx.status();
  posts.length = 0;
  reply = () => ({ status: 200, body: { ok: true } });
});

const slot = (id) => S.data.status.slots.find((v) => v.id === id);
const toastText = () => elOf('toast').textContent;
/** 눌러야 끝나는 답 (보낸 뒤 답이 오기 전에 무엇을 해 보는 시험) */
function held() {
  let open;
  const gate = new Promise((r) => (open = r));
  reply = () => gate;
  return (r = { status: 200, body: { ok: true } }) => open(r);
}
const tick = () => new Promise((r) => setImmediate(r));
/** 문서에 단 함수로 보내기 (events.js) */
const fire = (type, e) => handlers[type].forEach((fn) => fn(e));
const inLayer = (dataset) => ({ dataset, closest: (sel) => (sel === '#layer' ? {} : sel === '.mmenu' ? null : { dataset, closest: () => ({}) }) });
const escKey = () => fire('keydown', { key: 'Escape', target: { dataset: {}, tagName: 'DIV' }, preventDefault() {} });
/** 모두 쉬는 상태 (작업 중 없음) */
function allIdle() {
  for (const v of S.data.status.slots) {
    v.busy = false;
    if (['busy', 'ask', 'shell', 'pending'].includes(v.status)) v.status = 'idle';
  }
}

/* ───── uiux#8: 표의 아래쪽 줄 ⋯ 메뉴는 위로 ───── */

test('uiux#8 PC 표의 아래쪽 세 줄은 ⋯ 메뉴도 위로 편다 (모델 · 문맥 칸과 같은 규칙)', () => {
  const ids = S.data.status.slots.map((v) => v.id);
  assert.equal(ids.length, 8);
  const up = (id) => /mm-up/.test(M.rowMenu(slot(id)));
  assert.deepEqual(ids.map(up), [false, false, false, false, false, true, true, true]);
  // 세션이 다섯 이하면 모두 아래로
  S.data.status.slots = S.data.status.slots.slice(0, 5);
  assert.ok(S.data.status.slots.every((v) => !up(v.id)));
});

/* ───── uiux#10: 폰 시트의 열기는 상태 줄 아래 주 단추 ───── */

test('uiux#10 폰 상세 시트: 「열기」는 상태 줄 아래 주 단추 · 메뉴 줄에는 없다 (PC ⋯ · 상세에는 그대로)', () => {
  const v = slot('sm');
  const s = D.detailSheetBody(v);
  const btn = s.indexOf('<button type="button" class="btn" data-act="rc" data-id="sm">');
  assert.ok(btn > s.indexOf('class="ds-st"') && btn < s.indexOf('class="ds-kv"'), '상태 줄 바로 아래');
  assert.equal(s.split('data-act="rc"').length - 1, 1, '메뉴에 같은 줄이 또 있다');
  assert.ok(!D.detailSheetBody(slot('ask2')).includes('data-act="rc"'), 'Remote Control 이 없으면 숨김');
  assert.match(M.menuBody(v, false), /data-act="rc"/, 'PC ⋯ 메뉴에는 그대로');
  assert.match(D.detailCard(v), /<button type="button" class="btn sm" data-act="rc"/, 'PC 상세는 주 단추 그대로');
});

/* ───── perf#4: 닫힌 메뉴는 그리지 않는다 ───── */

test('perf#4 PC 세션 표: 닫힌 메뉴의 안은 그리지 않는다 · 연 메뉴 하나만 · 빈 메뉴는 단추도 숨김', async () => {
  const { sessionsScreen } = await load('screens/sessions.js');
  const html = () => sessionsScreen(false);
  assert.equal((html().match(/class="mmenu"/g) || []).length, 0);
  assert.equal((html().match(/data-act="menu"/g) || []).length, 8 * 3 + 1, '줄마다 모델 · 문맥 · ⋯ + 전체');
  for (const id of ['sm', 'm:sm', 'c:sm', M.ALL]) {
    S.ui.menu = id;
    const h = html();
    assert.equal((h.match(/class="mmenu"/g) || []).length, 1, id);
    assert.match(h, /mm-open"?>[^]*?<span class="mmenu">/);
  }
  S.ui.menu = 'sm';
  assert.match(M.rowMenu(slot('sm')), /aria-expanded="true"/);
  // 할 일이 없는 세션은 ⋯ 를 숨긴다 (보호 · 꺼 둠 · 지난 대화 없음)
  const bare = { ...slot('off'), protected: true, parked: true, conv: false, rc: null, shells: null, cmds: [] };
  assert.equal(M.rowMenu(bare), '');
});
