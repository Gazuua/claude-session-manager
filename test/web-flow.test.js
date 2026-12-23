'use strict';
/* 화면이 읽고 다시 그리는 흐름 (web/js/api.js · frame.js · 리뷰 2026-12-02): 브라우저 없이 — 작은 가짜 DOM 위에서 실제 화면 모듈을 돌린다
 * - 읽기: 읽는 중에 또 부르면 한 번 더 · 보내기 전에 출발한 읽기는 버림 · 숨은 화면은 안 읽음 · 끊기면 보내는 중인 것도 그만 기다림 · 늦게 온 옛 폴더 · 로그 줄이 빠지지 않음 · 다시 보이면 새 화면 파일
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
  setAttribute(n, v) {
    this._a.set(n, String(v));
  }
  removeAttribute(n) {
    this._a.delete(n);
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
const fire = (type, target, more = {}) => env.listeners.filter(([t]) => t === type).forEach(([, fn]) => fn({ type, target, ...more }));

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
  Object.assign(S.net, { ok: Date.now(), fail: 0, inflight: false, pollAt: 0, again: false, shownAt: 0, web: null });
  Object.assign(S.data, { status: status(), events: null, eventsMore: [], eventsEnd: false, folders: null, slotLog: null, recent: null });
  F.closeLayer();
}
const gets = (p) => calls.filter((c) => c.method === 'GET' && c.url.startsWith(p));

/* ───── 읽기 (api.js) ───── */

test('읽는 중에 또 부르면 끝나는 대로 한 번 더 (탭 · 세션 · 로그 종류를 바꾼 뒤 · 보낸 뒤의 읽기가 묻히지 않게)', async () => {
  fresh();
  A.poll();
  A.poll(); // 화면을 바꾼 쪽의 읽기
  assert.equal(gets('api/status').length, 1, '겹쳐 보내지는 않는다');
  gets('api/status')[0].ok(status());
  await tick();
  assert.equal(gets('api/status').length, 2, '끝나는 대로 한 번 더');
  gets('api/status')[1].ok(status());
  await tick();
  // 5초 타이머는 읽는 중이면 그것으로 (한 번 더를 쌓지 않는다)
  A.poll();
  A.pollTick();
  gets('api/status')[2].ok(status());
  await tick();
  assert.equal(gets('api/status').length, 3);
});

test('보내기 전에 출발한 읽기는 버리고 다시 읽는다 — 누르는 즉시 그린 모양(스위치)을 옛 값이 덮지 않게', async () => {
  fresh();
  A.poll(); // 5초 읽기가 날아가는 중
  await sleep(3);
  S.data.status.mode.autoSwitch = !S.data.status.mode.autoSwitch; // 누르는 즉시 그린 모양
  const want = S.data.status.mode.autoSwitch;
  const sent = A.postJson('api/auto-switch', { enabled: want });
  gets('api/status')[0].ok(status()); // 옛 값 (보내기 전 상태)
  await tick();
  assert.equal(S.data.status.mode.autoSwitch, want, '옛 읽기가 덮지 않는다');
  assert.equal(gets('api/status').length, 2, '다시 읽는다');
  calls.find((c) => c.method === 'POST').ok({ ok: true });
  assert.equal((await sent).ok, true);
  const after = status();
  after.mode.autoSwitch = want;
  gets('api/status')[1].ok(after);
  await tick();
  assert.equal(S.data.status.mode.autoSwitch, want);
});

test('화면 갱신 주기 (SPEC 14.5 · 사용자 요청 2026-12-04): 고른 주기가 됐을 때만 읽는다 (기본 2초 · 이 기기에만) — 자주 불려도 그사이에는 읽지 않는다', async () => {
  fresh();
  assert.equal(S.ui.pollEvery, 2, '저장된 값이 없으면 2초');
  A.pollTick();
  assert.equal(gets('api/status').length, 1, '때가 됐다 (읽은 적 없음)');
  gets('api/status')[0].ok(status());
  await tick();
  A.pollTick();
  A.pollTick();
  assert.equal(gets('api/status').length, 1, '방금 읽었다 — 주기가 차기 전에는 읽지 않는다');
  S.net.pollAt = Date.now() - 1950;
  A.pollTick();
  assert.equal(gets('api/status').length, 2, '2초가 찼다');
  gets('api/status')[1].ok(status());
  await tick();
  // 주기를 바꾸면 그 주기로 (이 기기에 저장 · 모르는 값은 받지 않는다)
  S.setPollEvery(5);
  S.net.pollAt = Date.now() - 3000;
  A.pollTick();
  assert.equal(gets('api/status').length, 2, '5초로 바꿨다 — 3초에는 읽지 않는다');
  S.setPollEvery(7);
  assert.equal(S.ui.pollEvery, 5);
  S.setPollEvery(1);
  S.net.pollAt = Date.now() - 1000;
  A.pollTick();
  assert.equal(gets('api/status').length, 3);
  gets('api/status')[2].ok(status());
  await tick();
  S.setPollEvery(2);
});

test('숨은 화면은 읽지 않는다 (다시 보이면 바로 읽는다) — 첫 읽기는 한다', async () => {
  fresh();
  globalThis.document.hidden = true;
  A.poll();
  A.pollTick();
  assert.equal(calls.length, 0);
  S.data.status = null;
  A.poll();
  assert.equal(gets('api/status').length, 1, '아직 그린 적이 없으면 읽는다');
  gets('api/status')[0].ok(status());
  await tick();
});

test('보내는 중에 상태 읽기가 끊기면 그만 기다린다 — 「응답 없음」 (창이 「보내는 중」으로 굳지 않게) · 응답 코드가 온 실패는 끊김이 아니다', async () => {
  fresh();
  const sent = A.postJson('api/slots/sm/restart', { confirm: true, now: true });
  A.poll();
  gets('api/status')[0].fail(new Error('500'));
  await tick();
  assert.equal(calls.find((c) => c.method === 'POST').signal.aborted, false, '서버가 답했다 — 연결은 살아 있다');
  A.poll();
  gets('api/status')[1].fail(new TypeError('Failed to fetch'));
  const r = await sent;
  assert.deepEqual(r, { ok: false, status: 0, body: { error: '응답 없음' } });
  assert.ok(S.net.fail > 0);
  // 보낸 것은 끝까지 기다린다 (끊기지 않으면): Fable 복귀는 확인 질의를 기다린다
  const slow = A.postJson('api/mode', { target: 'fable', confirm: true });
  await sleep(20);
  calls.filter((c) => c.method === 'POST')[1].ok({ ok: true });
  assert.equal((await slow).ok, true);
});

test('보내기가 연결이 끊겨 바로 실패해도(fetch TypeError) 「응답 없음」 — 서버에 닿았을 수 있다 · 그 밖의 던짐은 그대로 던진다', async () => {
  fresh();
  const sent = A.postJson('api/slots/sm/restart', { confirm: true, now: true });
  calls.find((c) => c.method === 'POST').fail(new TypeError('Failed to fetch'));
  assert.deepEqual(await sent, { ok: false, status: 0, body: { error: '응답 없음' } });
  const odd = A.postJson('api/slots/sm/restart', { confirm: true, now: true });
  calls.filter((c) => c.method === 'POST')[1].fail(new Error('다른 까닭'));
  await assert.rejects(odd, /다른 까닭/);
});

test('보내기 전에 출발해 멎어 있던 읽기가 실패해도 그 뒤에 보낸 것은 끊지 않는다 — 그 뒤에 출발한 읽기까지 실패해야 (2차 리뷰 — 재시작이 「실패」로 보이고 다시 누르면 두 번 돌았다)', async () => {
  fresh();
  A.poll(); // 연결이 멎은 동안 출발한 읽기
  await sleep(3);
  const sent = A.postJson('api/slots/sm/restart', { confirm: true, now: true }); // 연결이 돌아온 뒤 누름
  const post = calls.find((c) => c.method === 'POST');
  gets('api/status')[0].fail(Object.assign(new Error('signal timed out'), { name: 'TimeoutError' })); // 옛 읽기가 10초 제한으로
  await tick();
  assert.equal(post.signal.aborted, false, '보낸 뒤의 연결은 모른다');
  assert.ok(S.net.fail > 0, '끊김으로는 센다');
  // 보낸 뒤에 출발한 읽기도 실패 → 정말 끊겼다
  await sleep(3);
  A.poll();
  gets('api/status').at(-1).fail(new TypeError('Failed to fetch'));
  assert.deepEqual(await sent, { ok: false, status: 0, body: { error: '응답 없음' } });
});

test('보조 읽기(로그 · 폴더)의 실패는 끊김이 아니다 · 늦게 온 옛 폴더 · 옛 로그 종류 · 옛 세션의 로그는 버린다', async () => {
  fresh({ tab: 'log' });
  A.poll();
  gets('api/status')[0].ok(status());
  await tick();
  gets('api/events')[0].fail(new TypeError('Failed to fetch'));
  await tick();
  assert.equal(S.net.fail, 0);
  assert.ok(S.net.ok > 0);
  // 폴더: 읽는 사이 다른 폴더로 옮겼다
  S.ui.folderDir = 'a';
  S.data.folders = 'B 폴더';
  const p = A.loadFolders();
  S.ui.folderDir = 'b';
  gets('api/folders?parent=a')[0].ok({ managed: [], candidates: [] });
  await p;
  assert.equal(S.data.folders, 'B 폴더', '옛 폴더가 새 폴더를 덮지 않는다');
  // 끊겨서 실패한 것은 워크스페이스로 돌아가지 않는다 (폴더가 없어진 것이 아니다)
  S.ui.folderDir = 'c';
  const q = A.loadFolders();
  gets('api/folders?parent=c')[0].fail(new TypeError('Failed to fetch'));
  await assert.rejects(q);
  assert.equal(S.ui.folderDir, 'c');
  // 폴더가 없어졌다 (404) → 워크스페이스로 돌아가 그 목록을 넣는다 (2차 리뷰 — 받은 목록을 버려 없어진 폴더의 옛 목록이 남았다)
  S.ui.folderDir = 'gone';
  S.data.folders = '없어진 폴더의 옛 목록';
  const g = A.loadFolders();
  gets('api/folders?parent=gone')[0].ok({ error: 'dir' }, 404);
  await tick();
  const top = { managed: [], candidates: [{ dir: 'proj-top' }] };
  calls.filter((c) => c.url === 'api/folders').at(-1).ok(top);
  await g;
  assert.equal(S.ui.folderDir, '');
  assert.equal(S.data.folders, top, '워크스페이스 목록');
  // 로그 종류를 바꿨다
  S.ui.logKind = 'switch';
  const e = A.loadEvents(false);
  S.ui.logKind = 'restart';
  calls[calls.length - 1].ok({ events: [{ t: 1, id: 'aaaaaaaaaa' }] });
  await e;
  assert.equal(S.data.events, null);
  // PC: 고른 세션을 바꿨다
  fresh({ phone: false });
  S.ui.sel = 'sm';
  A.poll();
  gets('api/status')[0].ok(status());
  await tick();
  S.ui.sel = 'sh';
  gets('api/events?limit=8')[0].ok({ events: [] });
  gets('api/events?limit=5&slot=sm')[0].ok({ events: [{ t: 1 }] });
  await tick();
  assert.equal(S.data.slotLog, null, '옛 세션의 로그가 새 세션 자리에 들어가지 않는다');
});

test('로그 더 보기 뒤 새 줄이 와도 경계의 줄이 빠지지 않는다 · 더 보기를 두 번 눌러도 한 번 · 겹친 줄은 거른다', async () => {
  fresh({ tab: 'log' });
  const ev = (i) => ({ t: 1_000_000 - i, id: (0xb00000000 + i).toString(16), action: `줄 ${i}` });
  const page = (a, b) => Array.from({ length: b - a }, (_, k) => ev(a + k));
  S.data.events = page(0, 30);
  S.data.eventsMore = page(30, 60);
  // 새 줄 둘 (번호 -1 · -2)
  const p = A.loadEvents(false);
  gets('api/events')[0].ok({ events: [ev(-2), ev(-1), ...page(0, 28)] });
  await p;
  const all = S.data.events.concat(S.data.eventsMore).map((e) => e.action);
  assert.deepEqual(all, [ev(-2), ev(-1), ...page(0, 60)].map((e) => e.action), '빠진 줄 · 겹친 줄 없음');
  // 더 보기 두 번
  const m1 = A.loadEvents(true);
  const m2 = A.loadEvents(true);
  const more = gets('api/events').filter((c) => c.url.includes('before='));
  assert.equal(more.length, 1, '진행 중이면 또 보내지 않는다');
  more[0].ok({ events: page(58, 88) }); // 경계가 겹쳐 온 것
  await Promise.all([m1, m2]);
  const ids = S.data.events.concat(S.data.eventsMore).map((e) => e.id);
  assert.equal(new Set(ids).size, ids.length, '같은 줄이 두 번 붙지 않는다');
  assert.equal(ids.length, 2 + 88);
  // 30줄이 모두 새것이면 사이가 비었을 수 있다 → 처음 쪽부터
  const r = A.loadEvents(false);
  gets('api/events').at(-1).ok({ events: page(-40, -10) });
  await r;
  assert.equal(S.data.eventsMore.length, 0);
  assert.equal(S.data.events.length, 30);
});

test('첫 「더 보기」가 오는 사이 5초 읽기가 와도 경계의 줄이 빠지지 않는다 (2차 리뷰 — 첫 쪽을 갈아 끼워 줄 28 · 29 가 빠졌다)', async () => {
  fresh({ tab: 'log' });
  const ev = (i) => ({ t: 1_000_000 - i, id: (0xc00000000 + i).toString(16), action: `줄 ${i}` });
  const page = (a, b) => Array.from({ length: b - a }, (_, k) => ev(a + k));
  S.data.events = page(0, 30);
  S.data.eventsMore = [];
  const m = A.loadEvents(true); // 첫 더 보기 (아직 eventsMore 가 비었다)
  const p = A.loadEvents(false); // 그사이 5초 읽기 — 새 줄 둘
  const [more, first] = [gets('api/events').find((c) => c.url.includes('before=')), gets('api/events').find((c) => !c.url.includes('before='))];
  first.ok({ events: [ev(-2), ev(-1), ...page(0, 28)] });
  await p;
  more.ok({ events: page(30, 60) });
  await m;
  const all = S.data.events.concat(S.data.eventsMore).map((e) => e.action);
  assert.deepEqual(all, [ev(-2), ev(-1), ...page(0, 60)].map((e) => e.action), '빠진 줄 · 겹친 줄 없음');
});

test('다시 보인 뒤 첫 읽기에서 화면 파일이 바뀌었으면 새로 받는다 — 브라우저 탭도 · 열린 창이 있으면 다음에', async () => {
  fresh();
  S.net.web = 'v1';
  const v2 = () => Object.assign(status(), { web: 'v2' });
  A.poll(); // 보고 있는 중에는 바꾸지 않는다
  gets('api/status')[0].ok(v2());
  await tick();
  assert.equal(env.reloads, 0);
  // 뒤에 가 있던 사이 멎은 읽기가 있어도 그 다음 읽기에서 (5초를 넘겨도)
  S.data.status = status();
  A.poll();
  A.pollFresh();
  gets('api/status')[1].fail(new TypeError('Failed to fetch'));
  await tick();
  assert.equal(env.reloads, 0);
  gets('api/status')[2].ok(v2());
  await tick();
  assert.equal(env.reloads, 1, '앱(csmApp)이 아니어도');
  // 열린 창이 있으면 그대로 (다음에 열 때)
  S.data.status = status();
  S.ui.layer = { kind: 'confirm', title: 'x', ok: 'y' };
  A.pollFresh();
  gets('api/status')[3].ok(v2());
  await tick();
  assert.equal(env.reloads, 1);
  S.ui.layer = null;
});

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
  // 펼친 목록을 10초 넘게 열어 두어도 그대로 (2차 리뷰 — 10초 뒤 다시 그려져 닫혔다) · 마지막 만짐 뒤 60초가 넘으면 푼다 (닫는 Esc 가 페이지로 안 온 경우)
  const real = Date.now;
  try {
    Date.now = () => real() + 11_000;
    F.render();
    assert.doesNotMatch($('scr').innerHTML, /proj-ask-셋/, '10초가 지나도 펼친 채');
    Date.now = () => real() + 61_000;
    F.render();
    assert.match($('scr').innerHTML, /proj-ask-셋/, '60초가 넘으면 푼다');
  } finally {
    Date.now = real;
  }
  // 바꾼 값 · 떠남 · Esc 뒤에는 바로 푼다
  for (const [type, more] of [
    ['change', {}],
    ['focusout', {}],
    ['keydown', { key: 'Escape' }],
  ]) {
    $('scr').querySelector('select[data-field="model"]').focus();
    fire('pointerdown', globalThis.document.activeElement);
    changeTitle('ask1', `proj-ask-${type}`);
    F.render();
    assert.doesNotMatch($('scr').innerHTML, new RegExp(`proj-ask-${type}`), type);
    fire(type, globalThis.document.activeElement, more);
    F.render();
    assert.match($('scr').innerHTML, new RegExp(`proj-ask-${type}`), `${type} 뒤에는 푼다`);
  }
  fire('keydown', globalThis.document.activeElement, { key: 'ArrowDown' }); // 키로 만져도 막는다
  changeTitle('ask1', 'proj-ask-키');
  F.render();
  assert.doesNotMatch($('scr').innerHTML, /proj-ask-키/);
  fire('focusout', globalThis.document.activeElement);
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

test('끊기면 본문을 흐리게 · 언제 값인지 (PC 「끊김 / 2분 전」 · 폰 「끊김 · 2분 전」) · 다시 붙으면 그대로', () => {
  fresh({ phone: false });
  const now = Date.now();
  Object.assign(S.net, { ok: now - 125_000, fail: now });
  F.updateTop();
  assert.equal($('sync').textContent, '끊김');
  assert.equal($('sync-sub').textContent, '2분 전');
  assert.ok($('scr').classList.contains('stale'));
  // 1분 앞뒤: 59.6초는 「1분 전」 (2차 리뷰 — 반올림하면 60 인데 분은 버려 「방금 전」이 한 번 떴다)
  Object.assign(S.net, { ok: now - 59_600 });
  F.updateTop();
  assert.equal($('sync-sub').textContent, '1분 전');
  Object.assign(S.net, { ok: now - 59_400 });
  F.updateTop();
  assert.equal($('sync-sub').textContent, '59초 전');
  Object.assign(S.net, { ok: now - 125_000 });
  fresh({ phone: true });
  Object.assign(S.net, { ok: now - 125_000, fail: now });
  F.updateTop();
  assert.equal($('sync').textContent, '끊김 · 2분 전');
  assert.ok($('scr').classList.contains('stale'));
  S.net.ok = Date.now();
  F.updateTop();
  assert.ok(!$('scr').classList.contains('stale'));
  assert.equal($('sync').textContent, '정상');
  // 볼 일 수는 「세션」 메뉴의 배지에 (디자인 v4) — 이상이 섞이면 빨강 · 없으면 숨김 · 읽는 이름에도
  const badge = $('alerts-n');
  assert.match(badge.textContent, /^\d+$/);
  assert.ok(!badge.hidden && badge.classList.contains('bad'));
  assert.equal(badge.getAttribute('aria-label'), `확인 ${badge.textContent}`);
  const s0 = S.data.status;
  S.data.status = { ...s0, slots: [], limits: [], outage: null, login: null, pc: null, mode: { ...s0.mode, returnDue: false } };
  F.updateTop();
  assert.ok(badge.hidden);
  S.data.status = s0;
  // 처음부터 못 붙었으면 그릴 값이 없다
  Object.assign(S.net, { ok: 0, fail: now });
  F.updateTop();
  assert.equal($('sync').textContent, '끊김');
});

/* ───── 전체 리뷰 2026-12-22 ───── */

test('PC 상세 열은 값이 바뀌어 다시 그려도 보던 자리 그대로 · 다른 세션을 고르면 처음부터', () => {
  fresh({ phone: false });
  S.ui.sel = 'ask1';
  F.render(true);
  const side = () => $('scr').querySelector('.pn-detail');
  side().scrollTop = 180;
  changeTitle('ask1', 'proj-ask-새값');
  F.render();
  assert.equal(side().scrollTop, 180);
  S.ui.sel = 'sm';
  F.render(true);
  assert.equal(side().scrollTop, 0);
});

test('PC 로그의 옆 칸도 보던 자리 그대로 (고르자마자 맨 위로 갔다 · 2026-12-23 리뷰) · 다른 화면의 옆 칸은 처음부터', () => {
  fresh({ phone: false });
  const was = S.ui.tab;
  const side = () => $('scr').querySelector('.pn-stick');
  S.ui.tab = 'log';
  F.render(true);
  side().scrollTop = 240;
  S.ui.logSlot = 'ask1';
  F.render(true);
  assert.equal(side().scrollTop, 240);
  S.ui.tab = 'settings';
  F.render(true);
  assert.equal(side().scrollTop, 0);
  S.ui.tab = was;
  S.ui.logSlot = null;
});

test('폰 시트를 굴리는 중(손가락이 닿아 있거나 미끄러지는 중)에는 시트를 갈아 끼우지 않는다 — 멈추면 새 값', async () => {
  fresh();
  F.openLayer({ kind: 'sheet', id: 'ask1' });
  const el = $('layer').querySelector('.sheet');
  fire('touchstart', el, { touches: [{}] });
  changeTitle('ask1', 'proj-ask-굴림');
  F.render();
  assert.doesNotMatch($('layer').innerHTML, /굴림/);
  fire('touchend', el, { touches: [] });
  fire('scroll', el);
  F.render();
  assert.doesNotMatch($('layer').innerHTML, /굴림/, '손을 뗀 뒤 미끄러지는 동안');
  await sleep(350);
  F.render();
  assert.match($('layer').innerHTML, /굴림/);
});

test('폰 위 띠의 「추가」 단추는 바뀔 때만 새로 만든다 (읽을 때마다 새로 만들어 누름 · 포커스가 빠졌다)', () => {
  fresh();
  F.render(true);
  const b = $('top-slot').querySelector('button');
  Object.defineProperty($('top-slot'), 'innerHTML', { configurable: true, get: () => '브라우저가 고쳐 쓴 글자', set() { throw new Error('다시 만들었다'); } });
  F.updateTop();
  assert.equal($('top-slot').querySelector('button'), b);
  delete $('top-slot').innerHTML;
});

test('고른 세션이 목록에서 빠지면 고름을 푼다 — 오른쪽 로그가 옛 세션의 것에 머물지 않는다', async () => {
  fresh({ phone: false });
  S.ui.sel = 'sm';
  S.data.slotLog = { id: 'sm', events: [] };
  A.poll();
  await tick();
  const s = status();
  s.slots = s.slots.filter((v) => v.id !== 'sm');
  gets('api/status')[0].ok(s);
  await tick();
  await tick();
  // 상세 칸은 맨 앞 세션으로 — 최근 로그와 그 세션의 로그를 같이 읽는다
  assert.deepEqual([S.ui.sel, S.data.slotLog, S.paneSlot().id], [null, null, s.slots[0].id]);
  assert.deepEqual(gets('api/events').slice(-2).map((c) => c.url), ['api/events?limit=8', `api/events?limit=5&slot=${s.slots[0].id}`]);
  gets('api/events').slice(-2).forEach((c) => c.ok({ events: [] }));
  await tick();
});
