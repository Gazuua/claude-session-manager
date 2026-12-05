'use strict';
/* 화면 그리기 연기 시험 (web/js · 리뷰 2026-12-02): 브라우저 없이 화면 모듈을 node 에서 읽어 그려 본다
 * - 상태: 꾸민 것(tools/ui-compare 의 fixture · demo) · 실제 감시(test/kit.js)의 점검 → API 의 /api/status 그대로 · 첫 읽기 전(값 없음)
 * - 화면마다 진입 함수만 부른다: 탭(세션 · 폴더 · 자원 · 로그 · 설정 항목마다) × 폰 · PC · 세션 상세(폰 = 아래 시트 · PC = 오른쪽 열)
 * - 던지지 않는다 · 'undefined' · 'NaN' · 'Infinity' · '[object Object]' 글자가 없다 (그리기 함수의 안쪽 이름 · 모양에는 기대지 않는다)
 * DOM 은 쓰지 않는다 — window(아이콘 · 폭) · location · localStorage 만 가짜로 (그리는 모듈은 서버 · 동작 · 이벤트를 모른다 · structure.test.js) */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { makeApi } = require('../src/server/api.js');
const fx = require('../tools/ui-compare/fixture.js');
const demo = require('../tools/ui-compare/demo.js');
const { makeMonitor } = require('./kit.js');
const { tmp, uuid, L, sessionFile, writeJsonl, transcriptPath } = require('./helpers.js');

const WEB = path.join(__dirname, '..', 'web', 'js');
// 화면마다 진입 함수 (frame.js 의 screen 이 고르는 것) — 이름이 바뀌면 이 표를 고친다
const ENTRY = {
  sessions: ['screens/sessions.js', 'sessionsScreen'],
  folders: ['screens/folders.js', 'foldersScreen'],
  res: ['screens/res.js', 'resScreen'],
  log: ['screens/log.js', 'logScreen'],
  settings: ['screens/settings.js', 'settingsScreen'],
};
const ALL = '*'; // 「전체」 시트 (screens/menus.js ALL)
const BAD = /undefined|NaN|Infinity|\[object Object\]/;

let phoneNow = true;
let dir = null;
let web = null;

/** 화면 모듈을 읽는다: 그대로 두면 node 가 형식을 몰라 경고하므로 "type": "module" 폴더에 복사해서 */
async function load() {
  if (web) return web;
  const store = new Map();
  globalThis.window = { hqIcon: (name, cls = '') => `<svg class="i ${cls}" data-i="${name}"></svg>`, matchMedia: () => ({ matches: phoneNow }) };
  globalThis.location = { hash: '' };
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) } });
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'csm-webjs-'));
  fs.cpSync(WEB, path.join(dir, 'js'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'package.json'), '{ "type": "module" }');
  const imp = (f) => import(pathToFileURL(path.join(dir, 'js', f)).href);
  const state = await imp('state.js');
  const dialogs = await imp('dialogs.js');
  const entry = {};
  for (const [tab, [file, name]] of Object.entries(ENTRY)) {
    const fn = (await imp(file))[name];
    assert.equal(typeof fn, 'function', `${file} ${name}: 화면 진입 함수가 없다 (이름이 바뀌었으면 이 시험의 ENTRY 를 고친다)`);
    entry[tab] = fn;
  }
  web = { state, dialogs, entry };
  return web;
}

test.after(() => {
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
});

/** 그린 것 하나 — 던지지 않고 · 글이고 · 이상한 글자가 없다 */
function check(where, draw, { empty = false } = {}) {
  let html;
  try {
    html = draw();
  } catch (e) {
    assert.fail(`${where}: 던짐 — ${e && e.stack}`);
  }
  assert.equal(typeof html, 'string', `${where}: 글이 아니다`);
  if (!empty) assert.ok(html.length > 0, `${where}: 비었다`);
  const m = BAD.exec(html);
  assert.ok(!m, m ? `${where}: 「${m[0]}」 — …${html.slice(Math.max(0, m.index - 100), m.index + 40)}…` : '');
}

/** 한 상태로 모든 화면을 그려 본다 (폰 · PC) */
async function renderAll(label, { status, events = null, res = null, folders = null }, { empty = false } = {}) {
  const { state, dialogs, entry } = await load();
  const { ui, data } = state;
  Object.assign(data, { status, events, eventsMore: [], eventsEnd: false, recent: events ? events.slice(0, 8) : null, folders, slotLog: null, res });
  const tabs = [...state.TABS.map((x) => x[0]), ...Object.keys(state.SUB)];
  for (const tab of tabs) assert.ok(ENTRY[tab], `${tab}: 새 화면은 이 시험의 ENTRY 에 진입 함수를 더한다`);
  const groups = [...new Set(status.slots.map((v) => v.group).filter(Boolean))];
  let n = 0;
  for (const phone of [true, false]) {
    phoneNow = phone;
    const at = (s) => `${label} · ${phone ? '폰' : 'PC'} · ${s}`;
    const draw = (where, fn) => (check(at(where), fn, { empty }), n++);
    Object.assign(ui, { layer: null, menu: null, sel: null, group: null, setPage: null, folderDir: '', ordering: false, orderIds: null });
    for (const tab of tabs) {
      ui.tab = tab;
      if (tab !== 'settings') draw(tab, () => entry[tab](phone));
      else for (const page of [null, ...state.SET_PAGES]) (ui.setPage = page), draw(`설정 ${page || '첫 화면'}`, () => entry.settings(phone));
    }
    ui.tab = 'sessions';
    ui.setPage = null;
    for (const g of groups) (ui.group = g), draw(`묶음 ${g}`, () => entry.sessions(phone));
    ui.group = null;
    // 세션 상세: 폰 = 줄을 누르면 아래 시트 (dialogs.js) · PC = 고른 세션이 오른쪽 열에
    for (const v of status.slots) {
      if (phone) {
        draw(`상세 ${v.id}`, () => dialogs.layerHtml({ kind: 'sheet', id: v.id }));
        continue;
      }
      ui.sel = v.id;
      data.slotLog = { id: v.id, events: (events || []).filter((e) => e.slot === v.id).slice(0, 4) };
      draw(`상세 ${v.id}`, () => entry.sessions(false));
    }
    Object.assign(ui, { sel: null });
    data.slotLog = null;
    if (phone) {
      draw('전체 시트', () => dialogs.layerHtml({ kind: 'sheet', id: ALL }));
      draw('모델 시트', () => dialogs.layerHtml({ kind: 'dash' }));
    }
  }
  return n;
}

test('꾸민 상태(tools/ui-compare fixture): 모든 화면 · 폰 · PC · 세션 상세를 그린다', async () => {
  const status = { ...fx.status(), slotUse: null };
  status.slotUse = fx.usageOf(status);
  const n = await renderAll('fixture', { status, events: fx.events().events, res: fx.resOf(status), folders: fx.folders() });
  assert.ok(n >= 40, `그린 수 ${n}`);
});

test('꾸민 상태(README 사진용 demo): 모든 화면을 그린다', async () => {
  const status = demo.status();
  await renderAll('demo', { status, events: demo.events().events, res: fx.resOf(status), folders: demo.folders() });
});

const NOW = Date.parse('2026-11-12T00:00:00Z');

/** 실제 감시(가짜 바깥)의 점검 → API 의 /api/status · /api/events · /api/folders 그대로 */
async function realWorld(t) {
  const ws = tmp(t, 'csm-ws-');
  for (const d of ['a', 'b', 'c', 'd', 'new-one']) fs.mkdirSync(path.join(ws, d));
  const w = makeMonitor(t, {
    slots: [
      { id: 'a', title: 'proj-a', dir: 'a' },
      { id: 'b', title: 'proj-b', dir: 'b' },
      { id: 'c', title: 'proj-c', dir: 'c', parked: true },
      { id: 'd', title: 'proj-d', dir: 'd', protected: true, model: 'sonnet' },
    ],
    config: { workspace: ws },
    now: NOW,
    fresh: true,
  });
  const { mon, home, events, cfg } = w;
  mon.slots[1].group = 'g1'; // 묶음 (SPEC 12.7)
  const cwd = (d) => path.join(ws, d);
  const sid = { a: uuid(), b: uuid(), d: uuid() };
  // a: Opus 로 일하는 중 · b: Fable 한도로 멈춤 · c: 꺼 둠 · d: 쉼 (기록 파일 아직 없음)
  sessionFile(home, { pid: 21, sessionId: sid.a, cwd: cwd('a'), status: 'busy', startedAt: NOW - 3600e3 });
  writeJsonl(transcriptPath(home, cwd('a'), sid.a), [L.user(NOW - 120e3, cwd('a'), sid.a), L.assistant(NOW - 60e3, 'claude-opus-5-5', { cc: 2000, cr: 180000 })]);
  sessionFile(home, { pid: 22, sessionId: sid.b, cwd: cwd('b'), status: 'idle', startedAt: NOW - 3600e3 });
  writeJsonl(transcriptPath(home, cwd('b'), sid.b), [L.assistant(NOW - 600e3, 'claude-fable-5-2'), L.fableLimit(NOW - 300e3)]);
  sessionFile(home, { pid: 24, sessionId: sid.d, cwd: cwd('d'), status: 'idle', startedAt: NOW - 60e3 });
  await mon.tick();
  w.setNow(NOW + 5e3);
  await mon.tick();
  const api = makeApi({ cfg, monitor: mon, events, getSlots: () => mon.slots, token: 'x'.repeat(64) });
  const status = await api.get['/api/status']({ who: { via: 'tailscale' } });
  assert.ok(status && Array.isArray(status.slots) && status.slots.length === 4, '상태가 왔다');
  const url = (p) => new URL(`http://127.0.0.1${p}`);
  return { status, events: api.get['/api/events']({ url: url('/api/events?limit=50') }).events, folders: api.get['/api/folders']({ url: url('/api/folders') }) };
}

test('실제 감시의 상태(API 그대로 · PC 값 · 세션 자원 없음): 모든 화면을 그린다', async (t) => {
  const real = await realWorld(t);
  assert.ok(real.status.slots.some((v) => v.status === 'limit'), '한도로 멈춘 세션이 있다');
  assert.ok(real.status.slots.some((v) => v.status === 'off'), '꺼진 세션이 있다');
  await renderAll('실제', { ...real, res: fx.resOf(real.status) });
});

test('첫 읽기 전(로그 · 폴더 · 자원 값이 아직 없음)에도 던지지 않는다', async (t) => {
  const real = await realWorld(t);
  await renderAll('첫 읽기 전', { status: real.status }, { empty: true });
});
