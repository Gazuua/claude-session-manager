'use strict';
/* 화면이 읽고 다시 그리는 흐름 (web/js/api.js · frame.js · 리뷰 2026-12-02): 브라우저 없이 — 작은 가짜 DOM 위에서 실제 화면 모듈을 돌린다
 * - 그리기: 열린 ⋯ 메뉴 · 포커스만 남은 고르기 칸은 본문을 막지 않음 · 다시 그려도 포커스 · 스크롤이 그 자리 · 시트는 새 값으로 · 시트에서 연 창을 닫으면 시트로 · 끊기면 본문을 흐리게
 * 화면 모듈은 ES 모듈이라 임시 폴더에 복사해 type: module 로 읽는다 (경고 없이) */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const fx = require('../tools/ui-compare/fixture.js');

/* ───── 가짜 DOM (이 화면이 쓰는 만큼만) ───── */
const VOID = new Set(['input', 'br', 'hr', 'img', 'meta', 'link', 'path', 'circle', 'rect', 'line', 'polyline', 'polygon', 'use']);
const unesc = (s) => s.replace(/&(amp|lt|gt|quot|#39);/g, (_, e) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" })[e]);
const camel = (k) => `data-${k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;

class El {
  constructor(tag, attrs = []) {
    this.tagName = tag.toUpperCase();
    this._a = new Map(attrs);
    this.children = [];
    this.parent = null;
    this.scrollTop = 0;
    this._html = '';
    this._text = '';
  }
  get attributes() {
    return [...this._a].map(([name, value]) => ({ name, value }));
  }
  getAttribute(n) {
    return this._a.has(n) ? this._a.get(n) : null;
  }
  get id() {
    return this.getAttribute('id') || '';
  }
  get className() {
    return this.getAttribute('class') || '';
  }
  set className(v) {
    this._a.set('class', String(v));
  }
  get classList() {
    const el = this;
    const list = () => el.className.split(/\s+/).filter(Boolean);
    const cl = {
      contains: (c) => list().includes(c),
      add: (c) => !list().includes(c) && (el.className = [...list(), c].join(' ')),
      remove: (c) => (el.className = list().filter((x) => x !== c).join(' ')),
      toggle: (c, f) => {
        const on = f === undefined ? !list().includes(c) : !!f;
        if (on) cl.add(c);
        else cl.remove(c);
        return on;
      },
    };
    return cl;
  }
  get dataset() {
    const a = this._a;
    return new Proxy({}, { get: (_t, k) => (a.has(camel(k)) ? a.get(camel(k)) : undefined), set: (_t, k, v) => (a.set(camel(k), String(v)), true), deleteProperty: (_t, k) => (a.delete(camel(k)), true) });
  }
  get textContent() {
    return this._text + this.children.map((c) => c.textContent).join('');
  }
  set textContent(v) {
    this.children = [];
    this._text = String(v);
  }
  get innerHTML() {
    return this._html;
  }
  set innerHTML(html) {
    const d = globalThis.document;
    if (d.activeElement !== this && this.contains(d.activeElement)) d.activeElement = d.body; // 떨어져 나간 요소의 포커스는 body 로
    this.children = [];
    this._text = '';
    this._html = html;
    parseInto(this, html);
  }
  contains(x) {
    for (let n = x; n; n = n.parent) if (n === this) return true;
    return false;
  }
  *walk() {
    for (const c of this.children) {
      yield c;
      yield* c.walk();
    }
  }
  getElementsByTagName(t) {
    return [...this.walk()].filter((e) => e.tagName === t.toUpperCase());
  }
  querySelectorAll(sel) {
    return [...this.walk()].filter((e) => e.matches(sel));
  }
  querySelector(sel) {
    return this.querySelectorAll(sel)[0] || null;
  }
  matches(sel) {
    return sel.split(',').some((s) => matchChain(this, s.trim().split(/\s+/)));
  }
  closest(sel) {
    for (let n = this; n instanceof El; n = n.parent) if (n.matches(sel)) return n;
    return null;
  }
  get offsetParent() {
    return this.parent;
  }
  focus() {
    const ok = /^(BUTTON|INPUT|SELECT|TEXTAREA)$/.test(this.tagName) || this._a.has('tabindex') || (this.tagName === 'A' && this._a.has('href'));
    if (ok && !this._a.has('disabled') && globalThis.document.body.contains(this)) globalThis.document.activeElement = this;
  }
}

/** 단순 선택자 하나 (태그 · .이름 · #번호 · [속성] · [속성="값"]) */
function matchSimple(el, s) {
  const m = /^([a-zA-Z][\w-]*)?((?:[.#][\w-]+|\[[^\]]+\])*)$/.exec(s);
  if (!m) throw new Error(`가짜 DOM 이 모르는 선택자: ${s}`);
  if (m[1] && el.tagName !== m[1].toUpperCase()) return false;
  for (const p of m[2].matchAll(/([.#])([\w-]+)|\[([\w-]+)(?:="([^"]*)")?\]/g)) {
    if (p[1] === '.' && !el.classList.contains(p[2])) return false;
    if (p[1] === '#' && el.id !== p[2]) return false;
    if (p[3] && (p[4] === undefined ? !el._a.has(p[3]) : el.getAttribute(p[3]) !== p[4])) return false;
  }
  return true;
}
/** 자손 선택자 (A B) */
function matchChain(el, parts) {
  if (!matchSimple(el, parts[parts.length - 1])) return false;
  let rest = parts.slice(0, -1);
  for (let n = el.parent; n instanceof El && rest.length; n = n.parent) if (matchSimple(n, rest[rest.length - 1])) rest = rest.slice(0, -1);
  return rest.length === 0;
}

function parseInto(root, html) {
  let cur = root;
  for (const m of String(html).matchAll(/<\/([a-zA-Z][\w-]*)\s*>|<([a-zA-Z][\w-]*)((?:\s+[^\s=>/]+(?:="[^"]*")?)*)\s*(\/?)>|([^<]+)/g)) {
    if (m[1]) {
      let n = cur;
      while (n !== root && n.tagName !== m[1].toUpperCase()) n = n.parent;
      if (n !== root) cur = n.parent;
    } else if (m[2]) {
      const el = new El(m[2], [...(m[3] || '').matchAll(/([^\s=]+)(?:="([^"]*)")?/g)].map((a) => [a[1].toLowerCase(), unesc(a[2] ?? '')]));
      el.parent = cur;
      cur.children.push(el);
      if (!m[4] && !VOID.has(m[2].toLowerCase())) cur = el;
    } else if (m[5]) {
      const t = new El('#text');
      t._text = unesc(m[5]);
      t.parent = cur;
      cur.children.push(t);
    }
  }
}

/* ───── 화면 모듈 읽기 · 가짜 서버 ───── */
let tmp;
let S; // state.js
let A; // api.js
let F; // frame.js
const env = { phone: true, reloads: 0, listeners: [] };
const calls = []; // 서버로 간 요청 { url, method, body, ok(j, status), fail(e), signal }

function makeDocument() {
  const body = new El('body');
  const d = {
    body,
    documentElement: new El('html'),
    activeElement: body,
    hidden: false,
    getElementById: (id) => [...body.walk()].find((e) => e.id === id) || null,
    querySelectorAll: (s) => body.querySelectorAll(s),
    querySelector: (s) => body.querySelector(s),
    contains: (x) => body.contains(x),
    addEventListener: (type, fn) => env.listeners.push([type, fn]),
  };
  parseInto(body, '<div id="app"></div><div id="toast"></div>');
  return d;
}
const fire = (type, target) => env.listeners.filter(([t]) => t === type).forEach(([, fn]) => fn({ type, target }));

test.before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'csm-web-flow-'));
  fs.cpSync(path.join(__dirname, '..', 'web', 'js'), path.join(tmp, 'js'), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'package.json'), '{"type":"module"}');
  Object.defineProperty(globalThis, 'localStorage', { value: { getItem: () => null, setItem() {} }, configurable: true, writable: true });
  globalThis.location = { hash: '', reload: () => env.reloads++ };
  globalThis.window = { matchMedia: () => ({ matches: env.phone, addEventListener() {} }), hqIcon: () => '<svg class="hqi"></svg>' };
  globalThis.document = makeDocument();
  globalThis.fetch = (url, o = {}) =>
    new Promise((resolve, reject) => {
      const c = { url: String(url), method: o.method || 'GET', body: o.body, signal: o.signal, ok: (j, status = 200) => resolve({ ok: status < 400, status, json: async () => j }), fail: reject };
      if (o.signal) o.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
      calls.push(c);
    });
  const load = (f) => import(pathToFileURL(path.join(tmp, 'js', f)).href);
  S = await load('state.js');
  A = await load('api.js');
  F = await load('frame.js');
  F.bindFrame();
});
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const tick = () => new Promise((r) => setImmediate(r));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const $ = (id) => globalThis.document.getElementById(id);
const status = () => fx.status();

/** 시험마다 처음부터: 폰 · 세션 화면 · 창 없음 · 읽은 상태 하나 */
function fresh({ phone = true, tab = 'sessions' } = {}) {
  calls.length = 0;
  env.phone = phone;
  env.reloads = 0;
  globalThis.document.hidden = false;
  Object.assign(S.ui, { tab, layer: null, menu: null, lastFocus: null, sel: null, folderDir: '', logKind: 'all', pressAt: 0, ordering: false, focusGrip: null });
  Object.assign(S.net, { ok: Date.now(), fail: 0, inflight: false, again: false, shownAt: 0, web: null });
  Object.assign(S.data, { status: status(), events: null, eventsMore: [], eventsEnd: false, folders: null, slotLog: null, recent: null });
  F.closeLayer();
}
const gets = (p) => calls.filter((c) => c.method === 'GET' && c.url.startsWith(p));

/* ───── 그리기 (frame.js) ───── */

const slotIn = (id) => S.data.status.slots.find((v) => v.id === id);
const changeTitle = (id, t) => {
  slotIn(id).title = t;
};

test('열린 ⋯ 메뉴 · 포커스만 남은 고르기 칸은 본문 갱신을 막지 않는다 — 고르기 칸을 만지는 동안만', () => {
  fresh({ phone: false });
  S.ui.menu = 'sh';
  F.render(true);
  changeTitle('ask1', 'proj-ask-새값');
  F.render();
  assert.match($('scr').innerHTML, /proj-ask-새값/, '메뉴가 열려 있어도 새 값');
  assert.match($('scr').innerHTML, /mm-open/, '메뉴는 열린 채');
  S.ui.menu = null;
  S.ui.sel = 'sm';
  F.render(true);
  const sel = $('scr').querySelector('select[data-field="model"]');
  sel.focus();
  changeTitle('ask1', 'proj-ask-둘');
  F.render();
  assert.match($('scr').innerHTML, /proj-ask-둘/, '포커스만 남은 칸은 막지 않는다');
  assert.equal(globalThis.document.activeElement.getAttribute('data-field'), 'model', '포커스는 새 칸으로');
  fire('pointerdown', globalThis.document.activeElement); // 펼쳤다
  changeTitle('ask1', 'proj-ask-셋');
  F.render();
  assert.doesNotMatch($('scr').innerHTML, /proj-ask-셋/, '만지는 동안은 그대로 (펼친 목록이 닫히지 않게)');
});

test('본문을 다시 그려도 포커스는 그 요소(같은 data-* 열쇠)에 머문다 — 5초 갱신 · ⋯ 열기', () => {
  fresh({ phone: false });
  const btn = () => $('scr').querySelector('button[data-act="menu"][data-id="sh"]');
  btn().focus();
  changeTitle('ask1', 'proj-ask-넷');
  F.render();
  assert.ok(globalThis.document.body.contains(globalThis.document.activeElement));
  assert.equal(globalThis.document.activeElement, btn(), '갱신 뒤에도 ⋯ 단추');
  S.ui.menu = 'sh';
  F.render(true);
  assert.equal(globalThis.document.activeElement, btn(), '메뉴를 열어도 ⋯ 단추 (그다음 Tab 이 메뉴로)');
  // 확인 창을 닫으면 연 단추로 (다시 그려져 떨어져 나갔어도)
  S.ui.menu = null;
  btn().focus();
  F.openLayer({ kind: 'confirm', title: '재시작', ok: '재시작' });
  changeTitle('ask1', 'proj-ask-다섯');
  F.closeLayer();
  assert.equal(globalThis.document.activeElement, btn());
});

test('입력이 없는 창(시트 · 셸 목록)은 새 값으로 다시 그린다 — 스크롤 · 포커스는 그대로 · 세션이 없어지면 닫는다 · 확인 · 편집 창은 연 때 그대로', () => {
  fresh();
  F.openLayer({ kind: 'sheet', id: 'ask1' });
  const sheet = () => $('layer').querySelector('.sheet');
  sheet().scrollTop = 120;
  const b = $('layer').querySelector('button[data-act="restart"]');
  b.focus();
  changeTitle('ask1', 'proj-ask-새값');
  F.render();
  assert.match($('layer').innerHTML, /proj-ask-새값/, '새 값');
  assert.equal(sheet().scrollTop, 120, '스크롤 그대로');
  assert.equal(globalThis.document.activeElement.getAttribute('data-act'), 'restart', '포커스 그대로');
  // 셸 목록: 끝난 셸이 남지 않는다
  F.openLayer({ kind: 'shells', id: 'sh' });
  slotIn('sh').shells = slotIn('sh').shells.slice(0, 1);
  F.render();
  assert.equal($('layer').querySelectorAll('[data-act="shell-kill"]').length, 1);
  // 세션이 없어졌다
  S.data.status.slots = S.data.status.slots.filter((v) => v.id !== 'sh');
  F.render();
  assert.equal(S.ui.layer, null, '닫는다');
  // 편집 창은 연 때 그대로 (고치던 것을 덮지 않게)
  F.openLayer({ kind: 'slot', id: 'ask1', form: { model: 'auto', effort: 'auto', ac: 'auto', idle: 'on', uc: 'off', apply: 'idle' } });
  const before = $('layer').innerHTML;
  changeTitle('ask1', 'proj-ask-편집중');
  F.render();
  assert.equal($('layer').innerHTML, before);
});

test('창 안의 고르기 · 스위치를 눌러도 몸의 스크롤 · 포커스가 그 자리 — 자동 포커스(이름 칸)는 처음 열 때만', () => {
  fresh();
  const L = { kind: 'group', old: null, form: { name: '', members: [] } };
  F.openLayer(L);
  assert.equal(globalThis.document.activeElement.getAttribute('data-name'), 'gname', '처음 열 때는 이름 칸');
  $('layer').querySelector('.edm-b').scrollTop = 80;
  $('layer').querySelector('.edm-bg').scrollTop = 35;
  $('layer').querySelector('button[data-name="member"][data-v="off"]').focus();
  L.form.members.push('off'); // events.js: 스위치를 누름 → renderLayer
  F.renderLayer();
  const a = globalThis.document.activeElement;
  assert.equal(a.getAttribute('data-name'), 'member', '이름 칸으로 가지 않는다 (폰 자판이 뜨지 않게)');
  assert.equal(a.getAttribute('data-v'), 'off');
  assert.equal($('layer').querySelector('.edm-b').scrollTop, 80);
  assert.equal($('layer').querySelector('.edm-bg').scrollTop, 35);
  // 스위치는 누르면 될 값(data-v)이 바뀐다 — 그래도 그 스위치에
  const U = { kind: 'add', dir: 'new-proj', conv: true, form: { title: 'x', position: 9, model: 'auto', effort: 'auto', ac: 'auto', idle: 'on', uc: 'off', launchNow: true, newConv: false } };
  F.openLayer(U);
  $('layer').querySelector('button[data-name="launchNow"]').focus();
  U.form.launchNow = false;
  F.renderLayer();
  assert.equal(globalThis.document.activeElement.getAttribute('data-name'), 'launchNow');
  F.closeLayer();
});

test('폰 시트에서 연 창(전원 · 설정 · 재시작 …)을 닫으면 그 시트로 — 저장 · 확인 뒤에도 · 전체 메뉴는 아니다', () => {
  fresh();
  const fromSheet = (id, layer) => {
    F.openLayer({ kind: 'sheet', id });
    // events.js onLayerClick: 시트를 닫고 본문의 같은 동작 → 그 동작이 창을 연다
    S.ui.layer = null;
    F.renderLayer();
    F.openLayer(layer);
  };
  fromSheet('sm', { kind: 'confirm', title: '세션 끄기', ok: '끄기' });
  F.closeLayer();
  assert.deepEqual([S.ui.layer.kind, S.ui.layer.id], ['sheet', 'sm'], '취소하면 시트로');
  F.closeLayer();
  assert.equal(S.ui.layer, null, '시트를 닫으면 목록');
  // 설정 창 → 작업 중이라 확인 창으로 바꿔 열었다 → 닫으면 시트
  fromSheet('sm', { kind: 'slot', id: 'sm', form: { model: 'auto', effort: 'auto', ac: 'auto', idle: 'on', uc: 'off', apply: 'now' } });
  F.openLayer({ kind: 'confirm', title: '지금 적용', ok: '적용' });
  F.closeLayer();
  assert.equal(S.ui.layer.kind, 'sheet');
  F.closeLayer();
  // 전체 메뉴(시트)는 돌아가지 않는다
  fromSheet('*', { kind: 'confirm', title: '전체 재시작', ok: '재시작' });
  F.closeLayer();
  assert.equal(S.ui.layer, null);
  // 시트를 그냥 닫은 뒤 연 창은 시트와 상관없다
  F.openLayer({ kind: 'sheet', id: 'sm' });
  F.closeLayer();
  F.openLayer({ kind: 'confirm', title: 'x', ok: 'y' });
  F.closeLayer();
  assert.equal(S.ui.layer, null);
});

test('끊기면 본문을 흐리게 · 위 띠에 언제 값인지 (PC 「연결 · 2분 전」 · 폰 「끊김 · 2분 전」) · 다시 붙으면 그대로', () => {
  fresh({ phone: false });
  const now = Date.now();
  Object.assign(S.net, { ok: now - 125_000, fail: now });
  F.updateTop();
  assert.equal($('sync').textContent, '끊김');
  assert.equal($('sync-sub').textContent, '연결 · 2분 전');
  assert.ok($('scr').classList.contains('stale'));
  assert.equal($('sync').dataset.tab, undefined, '끊김은 누르는 것이 아니다');
  fresh({ phone: true });
  Object.assign(S.net, { ok: now - 125_000, fail: now });
  F.updateTop();
  assert.equal($('sync').textContent, '끊김 · 2분 전');
  assert.ok($('scr').classList.contains('stale'));
  S.net.ok = Date.now();
  F.updateTop();
  assert.ok(!$('scr').classList.contains('stale'));
  // 처음부터 못 붙었으면 그릴 값이 없다
  Object.assign(S.net, { ok: 0, fail: now });
  F.updateTop();
  assert.equal($('sync').textContent, '끊김');
});
