'use strict';
/* 당겨서 새로 읽기 (web/js/pull.js · 2026-12-02 사용자 요청): 폰에서 본문 맨 위를 당겼다 놓으면 지금 한 번 읽는다
 * 화면 모듈을 브라우저 없이 불러 손가락 움직임을 흉내 낸다 (문서 · fetch 는 가짜) */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const fx = require('../tools/ui-compare/fixture.js');

const els = new Map();
const fakeEl = (id) => ({
  id,
  innerHTML: '',
  textContent: '',
  className: '',
  style: {},
  scrollTop: 0,
  dataset: {},
  classList: { s: new Set(), add(...c) { c.forEach((x) => this.s.add(x)); }, remove(...c) { c.forEach((x) => this.s.delete(x)); }, toggle(c, on) { on ? this.s.add(c) : this.s.delete(c); }, contains(c) { return this.s.has(c); } },
  setAttribute() {},
  querySelector: () => null,
  querySelectorAll: () => [],
  contains: () => true,
  getBoundingClientRect: () => ({ top: 52 }),
  focus() {},
});
const elOf = (id) => {
  if (!els.has(id)) els.set(id, fakeEl(id));
  return els.get(id);
};
const handlers = {};
const warn = process.emitWarning;
process.emitWarning = (w, ...rest) => (/Module type of .*web[\/]js/.test(String(w)) ? undefined : warn.call(process, w, ...rest));
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => null, setItem() {}, removeItem() {} } });
globalThis.window = globalThis;
globalThis.hqIcon = (n) => `<svg class="hqi i-${n}"></svg>`;
let phone = true;
globalThis.matchMedia = (q) => ({ matches: /max-width: 700px/.test(q) ? phone : false, addEventListener() {} });
globalThis.addEventListener = () => {};
globalThis.location = { hash: '#sessions', href: '', reload() {} };
globalThis.document = {
  getElementById: (id) => (id === 'ptr' ? els.get('ptr') || null : elOf(id)),
  createElement: () => fakeEl(null),
  body: { appendChild: (el) => els.set(el.id, el) },
  documentElement: fakeEl('html'),
  activeElement: null,
  hidden: false,
  contains: () => true,
  querySelector: () => null,
  querySelectorAll: () => [],
  addEventListener: (type, fn, o) => (handlers[type] = (handlers[type] || []).concat({ fn, o })),
};
let reads = 0;
globalThis.fetch = async (url) => {
  if (String(url).startsWith('api/status')) reads++;
  return { ok: true, status: 200, json: async () => (String(url).startsWith('api/status') ? fx.status() : { events: [] }) };
};

const load = (f) => import(pathToFileURL(path.join(__dirname, '..', 'web', 'js', f)).href);
const fire = (type, y, x = 100) => {
  const e = { touches: type === 'touchend' ? [] : [{ clientY: y, clientX: x }], target: elOf('scr'), prevented: false, preventDefault() { this.prevented = true; } };
  for (const h of handlers[type] || []) h.fn(e);
  return e;
};
const pull = (to, from = 100, x) => {
  fire('touchstart', from, x);
  let last = null;
  for (let y = from; y <= from + to; y += 20) last = fire('touchmove', y, x);
  fire('touchend', from + to, x);
  return last;
};
const settle = () => new Promise((r) => setTimeout(r, 700));

let S;
test.before(async () => {
  S = await load('state.js');
  (await load('pull.js')).bindPull();
});

test('본문 맨 위에서 끝까지 당겼다 놓으면 한 번 읽는다 · 원이 돌다가 사라진다 · 당기는 동안은 본문이 같이 끌리지 않는다', async () => {
  reads = 0;
  const move = pull(200);
  assert.equal(move.prevented, true, '당기는 동안 기본 동작(본문이 끌림)을 막는다');
  assert.ok(els.get('ptr').classList.contains('spin'), '읽는 동안 돈다');
  await settle();
  assert.equal(reads, 1);
  assert.ok(!els.get('ptr').classList.contains('spin'), '읽은 뒤 사라진다');
});

test('조금만 당기면 · 본문이 내려가 있으면 · 가로로 밀면 · 창이 열려 있으면 · PC 면 읽지 않는다', async () => {
  reads = 0;
  pull(60); // 놓는 거리(64)의 두 배 + 시작 8 에 못 미친다
  elOf('scr').scrollTop = 300;
  pull(200);
  elOf('scr').scrollTop = 0;
  fire('touchstart', 100, 100);
  fire('touchmove', 110, 160); // 가로가 더 길다
  fire('touchmove', 300, 160);
  fire('touchend', 300, 160);
  S.ui.layer = { kind: 'sheet', id: 'sm' };
  pull(200);
  S.ui.layer = null;
  phone = false;
  pull(200);
  phone = true;
  await settle();
  assert.equal(reads, 0);
});
