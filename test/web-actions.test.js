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
const fakeEl = () => ({ innerHTML: '', textContent: '', className: '', dataset: {}, classList: { add() {}, remove() {}, toggle() {} }, querySelector: () => null, querySelectorAll: () => [], focus() {}, getAttribute: () => null, setAttribute() {}, removeAttribute() {} });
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
  return { ok: r.status >= 200 && r.status < 400, status: r.status, json: async () => r.body }; // status 0 = 끊겨서 그만 기다린 모양 (api.js postJson)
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

/* ───── webcode#1: 답이 늦게 와도 그사이 연 다른 창을 닫지 않는다 ───── */

test('webcode#1 act: 답이 오면 보낸 창만 닫는다 — 그사이 연 다른 창 · 그 창의 막음은 그대로', async () => {
  const open = held();
  const A0 = { kind: 'confirm', title: 'x', ok: 'ok' };
  F.openLayer(A0);
  const p = A.act(fetch('api/x', { method: 'POST', body: '{}' }), '됨', '실패');
  assert.equal(A0.busy, true, '보내는 동안 막는다');
  F.closeLayer(); // (폰 시트처럼) 보내자마자 닫혔다
  const B = { kind: 'sheet', id: 'sm', busy: true };
  F.openLayer(B); // 사용자가 다른 세션의 시트를 열었다 — 이 창은 제 일로 막혀 있다
  open();
  await p;
  assert.equal(S.ui.layer, B, '다른 창이 닫혔다');
  assert.equal(B.busy, true, '다른 창의 막음을 풀었다');
  // 보낸 창이 그대로 떠 있으면 그 창은 닫힌다 (평소)
  S.ui.layer = null;
  const C = { kind: 'confirm', title: 'y', ok: 'ok' };
  F.openLayer(C);
  await A.act(fetch('api/x', { method: 'POST', body: '{}' }), '됨', '실패');
  assert.equal(S.ui.layer, null);
  assert.equal(C.busy, false);
});

test('act: 끊겨서 그만 기다린 것(status 0)은 「실패」가 아니라 「… · 응답 없음」 · 창을 닫는다 (서버가 했을 수 있다 — 다시 눌러 두 번 돌지 않게 · 2차 리뷰)', async () => {
  const lost = () => Promise.resolve({ ok: false, status: 0, body: { error: '응답 없음' } }); // api.js postJson 이 그만 기다린 모양
  A.confirmRestart('sm');
  const L = S.ui.layer;
  await A.act(lost(), '세션 재시작 · session_manager', A.failText('세션 재시작 안 함'));
  assert.equal(toastText(), '세션 재시작 · session_manager · 응답 없음');
  assert.equal(S.ui.layer, null, '창을 닫는다');
  assert.equal(L.busy, false);
  // 응답 코드가 온 실패는 그대로 (창은 남는다)
  F.openLayer(L);
  await A.act(Promise.resolve({ ok: false, status: 409, body: { error: 'busy' } }), '세션 재시작 · session_manager', A.failText('세션 재시작 안 함'));
  assert.equal(toastText(), '세션 재시작 안 함 · 작업 중');
  assert.equal(S.ui.layer, L);
  // 성공 글자가 따로인 것(전체 설정 · 전체 켜기 · 끄기)도 무엇이 응답 없는지
  S.ui.layer = null;
  reply = () => ({ status: 0, body: { error: '응답 없음' } });
  A.openAllDialog();
  Object.assign(S.ui.layer.form, { effort: 'low' });
  A.saveAll(S.ui.layer);
  await tick();
  await tick();
  assert.equal(toastText(), '전체 설정 · 응답 없음');
  // Fable 복귀 (확인 질의를 기다리는 동안 끊기기 쉽다)
  S.data.status.mode.mode = 'opus';
  A.confirmMode('fable');
  await S.ui.layer.run();
  assert.equal(toastText(), '복귀 · Fable · 응답 없음');
  assert.equal(S.ui.layer, null);
});

/* ───── webcode#0: 쉬는 줄 알고 연 확인 창 ───── */

test('webcode#0 전체 재시작 · 압축: 열 때 모두 쉬었으면 「쉴 때」를 보낸다 (그새 일을 시작한 세션을 끊지 않게 — 쉬는 세션은 서버가 바로)', async () => {
  allIdle();
  for (const [open, url] of [
    [A.confirmRestartAll, 'api/slots/restart'],
    [A.confirmCompactAll, 'api/slots/compact'],
  ]) {
    posts.length = 0;
    open();
    assert.equal(S.ui.layer.seg, null, '작업 중이 없으면 고를 것이 없다');
    await S.ui.layer.run();
    assert.equal(posts[0].url, url);
    assert.equal(posts[0].body.when, 'idle');
  }
  // 작업 중이 있으면 고른 대로 (기본 쉴 때 · 지금)
  S.data.status = fx.status();
  posts.length = 0;
  A.confirmRestartAll();
  S.ui.layer.seg.value = 'now';
  await S.ui.layer.run();
  assert.equal(posts[0].body.when, 'now');
});

test('webcode#0 세션 하나 압축 · 재시작 · 끄기: 연 뒤에 일을 시작했으면 보내지 않고 경고를 붙여 다시 묻는다 · 쉬면 지금(idleSeen) · 서버가 409 busy 면 다시 묻는다', async () => {
  allIdle();
  // 압축: 쉬는 세션 → 지금 + idleSeen (쉴 때를 보내면 45초를 기다린다)
  A.confirmCompact('sm');
  await S.ui.layer.run();
  assert.deepEqual(posts.pop().body, { confirm: true, when: 'now', idleSeen: true });
  // 연 뒤에 일을 시작함 (새로 읽은 상태)
  A.confirmCompact('sm');
  const L = S.ui.layer;
  S.data.status = fx.status(); // sm 은 작업 중
  L.run();
  assert.equal(posts.length, 0, '경고 없이 보냈다');
  assert.equal(L.warned, true);
  assert.equal(L.seg.value, 'idle', '쉴 때 · 지금을 붙여 다시 묻는다 (기본 쉴 때)');
  await L.run();
  assert.deepEqual(posts.pop().body, { confirm: true, when: 'idle' });
  // 재시작: 경고 글을 붙인다
  allIdle();
  A.confirmRestart('sm');
  const R = S.ui.layer;
  assert.ok(!/지금 끊김/.test(R.detail(R)));
  S.data.status = fx.status();
  R.run();
  assert.equal(posts.length, 0);
  assert.match(R.detail(R), /작업 중 · 지금 끊김/);
  // 서버가 그새 바뀐 것을 알려도 (409 busy) 창이 남아 경고를 붙인다
  allIdle();
  reply = () => ({ status: 409, body: { error: 'busy' } });
  AS.confirmOff('sm');
  const O = S.ui.layer;
  await O.run();
  await tick();
  assert.equal(posts.pop().body.idleSeen, true);
  assert.equal(S.ui.layer, O, '창이 남는다');
  assert.equal(O.danger, true);
  assert.match(O.detail(O), /작업 중 · 지금 끊김/);
  assert.equal(toastText(), '끄기 안 함 · 작업 중');
});

test('webcode#0 전체 끄기: 쉬는 줄 알고 연 창에서 그새 일을 시작한 세션이 있으면 보내지 않고 경고를 붙여 다시 묻는다 · 서버가 409 busy 여도 (2차 리뷰)', async () => {
  allIdle();
  AS.confirmPowerAll('off');
  const L = S.ui.layer;
  assert.ok(!/지금 끊김/.test(L.detail(L)));
  assert.equal(L.danger, false);
  S.data.status = fx.status(); // 연 뒤에 일을 시작함 (새로 읽은 상태)
  const n = M.powerTargets().off.filter((v) => v.busy).length;
  assert.ok(n > 0);
  L.run();
  assert.equal(posts.length, 0, '경고 없이 껐다');
  assert.equal(L.danger, true);
  assert.match(L.detail(L), new RegExp(`작업 중 <span class="num">${n}</span>개 · 지금 끊김`));
  await L.run();
  assert.equal(posts.length, 1);
  assert.equal(posts[0].url, 'api/slots/off');
  assert.deepEqual(posts[0].body, { confirm: true }, '경고를 보고 누른 것 — 지금 끈다');
  // 쉬는 줄 알고 연 창은 idleSeen — 서버가 그새 바뀐 것을 알려도 (409 busy) 창이 남아 경고를 붙인다
  allIdle();
  posts.length = 0;
  reply = () => ({ status: 409, body: { error: 'busy' } });
  AS.confirmPowerAll('off');
  const O = S.ui.layer;
  await O.run();
  await tick();
  assert.equal(posts.pop().body.idleSeen, true);
  assert.equal(S.ui.layer, O, '창이 남는다');
  assert.equal(O.danger, true);
  assert.match(O.detail(O), /작업 중 · 지금 끊김/);
  // 작업 중이 있는 것을 보고 연 창은 그대로 보낸다 (늘지 않았으면)
  S.data.status = fx.status();
  posts.length = 0;
  reply = () => ({ status: 200, body: { ok: true, done: ['sm'], failed: [] } });
  AS.confirmPowerAll('off');
  const B = S.ui.layer;
  assert.equal(B.danger, true);
  await B.run();
  assert.deepEqual(posts[0].body, { confirm: true });
  assert.equal(toastText(), '전체 끄기 · 1');
});

test('전체 켜기도 confirm 을 보낸다 — 서버가 켜기 · 끄기 모두 요구한다 (SPEC 14.4 · 합친 뒤 찾음: 끄기에만 보내 「전체 켜기 안 함」)', async () => {
  S.data.status = fx.status();
  posts.length = 0;
  reply = () => ({ status: 200, body: { ok: true, done: ['off'], failed: [] } });
  if (!M.powerTargets().on.length) return; // 꾸민 데이터에 꺼진 세션이 있어야 한다
  AS.confirmPowerAll('on');
  await S.ui.layer.run();
  assert.equal(posts[0].url, 'api/slots/on');
  assert.equal(posts[0].body.confirm, true);
});

/* ───── webcode#10: 새 폴더 창의 처음 값 ───── */

test('webcode#10 새 폴더 · 폴더 추가 창은 같은 처음 값 (쉴 때 압축 20만부터 · Ultracode 끔)', () => {
  AS.openNewFolderDialog();
  const a = S.ui.layer.form;
  AS.openAddDialog('proj-x');
  const b = S.ui.layer.form;
  assert.equal(a.idle, 'on');
  assert.equal(a.uc, 'off');
  const { dir, ...ra } = a;
  const { title, ...rb } = b;
  assert.equal(dir, '');
  assert.equal(title, 'proj-x');
  assert.deepEqual(ra, rb);
});

/* ───── webcode#11: 재개 · 마치고 중단을 두 번 눌러도 한 번 ───── */

test('webcode#11 재개를 두 번 눌러도 답이 올 때까지는 한 번만 간다', async () => {
  const open = held();
  A.sendCmd('sh', 'resume');
  A.sendCmd('sh', 'resume');
  assert.equal(posts.length, 1);
  open();
  await tick();
  await tick();
  reply = () => ({ status: 200, body: { ok: true } });
  await A.sendCmd('sh', 'resume');
  assert.equal(posts.length, 2, '답이 온 뒤에는 다시 보낼 수 있다');
});

/* ───── webcode#14: 지금 적용 확인에서 취소하면 설정 창으로 ───── */

test('webcode#14 「지금 적용」 확인 창에서 취소 · Esc · 바깥 · 뒤로 → 고른 값 그대로 설정 창으로 돌아간다', () => {
  for (const how of ['close', 'esc', 'bg', 'back']) {
    A.openAllDialog();
    const E = S.ui.layer;
    Object.assign(E.form, { effort: 'low', apply: 'now' });
    A.saveAll(E);
    assert.equal(S.ui.layer.kind, 'confirm', '작업 중인 세션이 다시 뜬다 → 확인 창');
    if (how === 'close') fire('click', { target: inLayer({ act: 'close' }) });
    else if (how === 'esc') escKey();
    else if (how === 'bg') fire('click', { target: { dataset: { bg: '1' }, closest: () => null } });
    else assert.equal(window.csmBack(), true);
    assert.equal(S.ui.layer, E, how);
    assert.equal(E.form.effort, 'low');
    assert.equal(E.form.apply, 'now');
  }
  // 세션 하나: 팝업(쉴 때 · 지금)에서 지금 → 확인 창 → 취소면 팝업으로
  A.pickSetting('sm', 'effort', 'low');
  const P = S.ui.layer;
  P.apply = 'now';
  P.run();
  assert.equal(S.ui.layer.kind, 'confirm');
  escKey();
  assert.equal(S.ui.layer, P);
  assert.equal(P.apply, 'now');
  escKey();
  assert.equal(S.ui.layer, null, '돌아간 창에서 한 번 더 닫으면 끝');
});

/* ───── uiux#5: PC 에서 세션 하나의 쉴 때 압축 ───── */

test('uiux#5 PC 표의 문맥 칸 메뉴 · 상세에 쉴 때 압축 (자동 압축이 꺼졌으면 숨김) → 팝업 → 그 값으로 저장', async () => {
  const on = slot('sm');
  const off = slot('off');
  const menu = M.acMenuBody(on);
  assert.match(menu, /<div class="mm-h">쉴 때 압축<\/div>/);
  for (const k of ['on', '100k', 'off']) assert.match(menu, new RegExp(`data-field="idle" data-v="${k}"`));
  assert.match(menu, /data-v="on"><span>20만부터<\/span><i class="hqi i-check/, '지금 값에 ✓ (값 없음 = 20만부터)');
  assert.ok(!/data-field="idle"/.test(M.acMenuBody(off)), '자동 압축이 꺼졌으면 숨김 (SPEC 6.6)');
  assert.match(D.detailPane(on), /<span>쉴 때 압축<\/span><select class="sel" data-field="idle" data-id="sm"/);
  assert.ok(!/data-field="idle"/.test(D.detailPane(off)));
  // 고르면 팝업 → 적용 → 쉴 때 압축을 실어 보낸다
  A.pickSetting('sm', 'idle', '100k');
  assert.equal(S.ui.layer.title, 'session_manager · 쉴 때 압축 10만부터');
  S.ui.layer.run();
  await tick();
  assert.deepEqual(posts.pop().body.autocompact, { enabled: true, window: 'auto', idle: '100k' });
  // 지금 값 · 모르는 값 · 자동 압축이 꺼진 세션은 아무 일도 없다
  S.ui.layer = null;
  A.pickSetting('sm', 'idle', 'on');
  A.pickSetting('sm', 'idle', 'x');
  A.pickSetting('off', 'idle', '100k');
  assert.equal(S.ui.layer, null);
});

/* ───── uiux#8: 표의 아래쪽 줄 ⋯ 메뉴는 위로 ───── */

test('uiux#8 PC 표의 아래쪽 세 줄은 ⋯ 메뉴도 위로 편다 (모델 · 문맥 칸과 같은 규칙)', () => {
  const ids = S.data.status.slots.map((v) => v.id);
  assert.ok(ids.length > 5);
  const up = (id) => /mm-up/.test(M.rowMenu(slot(id)));
  assert.deepEqual(ids.map(up), ids.map((_, i) => i >= ids.length - 3)); // 아래쪽 세 줄만
  // 세션이 다섯 이하면 모두 아래로
  S.data.status.slots = S.data.status.slots.slice(0, 5);
  assert.ok(S.data.status.slots.every((v) => !up(v.id)));
});

/* ───── 상세의 동작 (디자인 v4 · uiux#10): 상태 줄 바로 아래 · 「열기」가 맨 앞의 채운 단추 ───── */

test('상세의 동작: 폰 시트 · PC 상세 칸이 같은 네모 단추 · 상태 줄 아래 · 「열기」가 맨 앞 (채운 단추) · 폰에만 「설정」 · 빼기는 맨 끝', () => {
  const v = slot('sm');
  const acts = (h) => [...h.matchAll(/class="tile( main)?" data-act="([a-z-]+)"/g)].map((m) => `${m[2]}${m[1] ? '*' : ''}`);
  const s = D.detailSheetBody(v);
  const pc = D.detailPane(v);
  for (const h of [s, pc]) {
    const at = h.indexOf('class="tile main" data-act="open" data-id="sm"');
    assert.ok(at > h.indexOf('class="ds-st"') && at < h.indexOf('class="ds-kv"'), '상태 줄 바로 아래');
    assert.equal(h.split('data-act="open"').length - 1, 1, '같은 단추가 또 있다');
    assert.match(h, /data-act="power" data-id="sm"/, '전원은 머리에');
  }
  assert.deepEqual([acts(s)[0], acts(s).at(-1)], ['open*', 'edit']);
  assert.deepEqual(acts(pc), acts(s).slice(0, -1), 'PC 는 설정을 그 자리에서 고른다');
  const other = slot('ask1');
  assert.match(D.detailSheetBody(other), /<div class="ds-end"><button[^>]*data-act="remove" data-id="ask1">[\s\S]*<\/div>$/, '빼기는 맨 끝');
  assert.ok(!s.includes('data-act="remove"'), '보호 슬롯은 뺄 수 없다');
  assert.ok(!D.detailSheetBody(slot('ask2')).includes('data-act="open"'), 'Remote Control 이 없으면 숨김');
  assert.match(M.menuBody(v), /data-act="open"/, 'PC ⋯ 메뉴에는 그대로');
});

/* ───── 「열기」 (사용자 요청 2026-12-30 · SPEC 14.7): 이 PC 의 브라우저면 터미널 탭 · 아니면 Remote Control ───── */

test('열기: 이 PC 면 그 세션의 터미널 탭으로 · 못 찾으면 웹으로 · 폰 · 다른 PC · 탭 없는 세션은 전처럼 Remote Control', async () => {
  const st = S.data.status;
  const v = slot('sm');
  const keep = { here: st.here, rc: v.rc, tab: v.tab, running: v.running };
  const opened = [];
  globalThis.open = (url) => void opened.push(url);
  v.rc = 'https://claude.ai/code/session_01AbC';
  v.running = v.tab = true;
  const press = async (answer) => {
    posts.length = opened.length = 0;
    elOf('toast').textContent = '';
    reply = () => answer;
    await A.openSlot('sm');
    return [posts.map((p) => p.url), opened.slice()];
  };
  const TAB = ['api/slots/sm/focus'];
  const ok = { status: 200, body: { ok: true, result: 'ok' } };
  const none = { status: 200, body: { ok: true, result: 'notfound' } };
  try {
    st.here = true;
    assert.deepEqual(await press(ok), [TAB, []], '탭으로 — 웹은 안 연다');
    assert.deepEqual(await press(none), [TAB, [v.rc]], '탭을 못 찾으면 웹으로');
    assert.deepEqual(await press({ status: 0, body: {} }), [TAB, [v.rc]], '답이 없어도 웹으로');
    v.rc = null;
    assert.ok(S.canOpen(v), 'Remote Control 이 없어도 탭이 있으면 「열기」');
    assert.match(M.menuBody(v), /data-act="open"/);
    assert.deepEqual(await press(none), [TAB, []]);
    v.rc = keep.rc || 'https://claude.ai/code/session_01AbC';
    v.tab = false;
    assert.deepEqual(await press(ok), [[], [v.rc]], '탭 없이 백그라운드에서 도는 세션');
    v.tab = true;
    for (const here of [false, undefined]) {
      st.here = here;
      assert.deepEqual(await press(ok), [[], [v.rc]], `폰 · 다른 PC · 옛 데몬 (${here})`);
    }
    v.rc = null;
    assert.equal(S.canOpen(v), false);
    assert.ok(!M.menuBody(v).includes('data-act="open"'), '갈 곳이 없으면 숨김');
  } finally {
    Object.assign(v, { rc: keep.rc, tab: keep.tab, running: keep.running });
    st.here = keep.here;
    reply = () => ({ status: 200, body: { ok: true } });
    delete globalThis.open;
    posts.length = 0;
  }
});

/* ───── 탭 정렬 (사용자 요청 2026-12-30 · SPEC 14.16) ───── */

test('탭 정렬: 전체 메뉴의 「탭」 — 옮길 수 있고 탭이 둘 이상일 때만 · 확인 창 없이 바로 · 순서를 바꾼 뒤의 토스트', async () => {
  const st = S.data.status;
  const keep = st.caps;
  const has = () => M.bulkMenuBody().includes('data-act="tabs-arrange"');
  try {
    assert.equal(has(), false, '못 하는 데몬(옛것 · dry-run)');
    st.caps = { ...keep, arrange: true };
    assert.ok(st.slots.filter((v) => v.tab).length > 1);
    assert.equal(has(), true);
    S.ui.picking = true;
    S.ui.picks = ['sm'];
    assert.equal(has(), false, '고른 세션만 볼 때는 없다');
    S.ui.picking = false;
    S.ui.picks = [];
    posts.length = 0;
    await AS.arrangeTabs();
    assert.deepEqual(posts.map((p) => p.url), ['api/tabs/arrange']);
    for (const [caps, want] of [[st.caps, /탭도 옮김/], [keep, /다시 만들 때/]]) {
      st.caps = caps;
      S.ui.orderChanged = true;
      AS.finishOrdering();
      assert.match(elOf('toast').textContent + elOf('toast').innerHTML, want);
    }
  } finally {
    st.caps = keep;
    posts.length = 0;
  }
});

/* ───── perf#4: 닫힌 메뉴는 그리지 않는다 ───── */

test('perf#4 PC 세션 표: 닫힌 메뉴의 안은 그리지 않는다 · 연 메뉴 하나만 · 빈 메뉴는 단추도 숨김', async () => {
  const { sessionsScreen } = await load('screens/sessions.js');
  const html = () => sessionsScreen(false);
  assert.equal((html().match(/class="mmenu"/g) || []).length, 0);
  assert.equal((html().match(/data-act="menu"/g) || []).length, S.data.status.slots.length * 3 + 1, '줄마다 모델 · 문맥 · ⋯ + 전체');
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

/* ───── arch#12: 실패 글자는 한 길 ───── */

test('arch#12 실패 토스트: 서버 코드는 한국어로 · 이미 한국어인 까닭은 그대로 · 모르는 영문 코드는 「실패」', async () => {
  const f = A.failText('끄기 안 함');
  assert.equal(f({ body: { error: 'kill' } }), '끄기 안 함 · 못 끔');
  assert.equal(f({ body: { error: '시작 시각 다름' } }), '끄기 안 함 · 시작 시각 다름');
  assert.equal(f({ body: { error: 'whatever' } }), '끄기 안 함 · 실패');
  assert.equal(f({ body: {} }), '끄기 안 함 · 실패');
  assert.equal(f({ body: { error: 'constructor' } }), '끄기 안 함 · 실패');
  assert.equal(A.failText('묶음 안 함', { name: '이름 · 20자까지' })({ body: { error: 'name' } }), '묶음 안 함 · 이름 · 20자까지');
  // 실제로: 전체 재시작이 경합으로 대상 없음
  allIdle();
  reply = () => ({ status: 409, body: { error: 'none' } });
  A.confirmRestartAll();
  await S.ui.layer.run();
  assert.equal(toastText(), '전체 재시작 안 함 · 대상 없음');
  // 응답의 error 를 글자에 그대로 넣는 곳이 없다 (표 · 까닭은 failText 하나로)
  const fs = require('node:fs');
  for (const p of ['actions.js', 'actions-slots.js']) {
    const src = fs.readFileSync(path.join(WEB, p), 'utf8');
    assert.ok(!/\$\{[^}]*r\.body && r\.body\.error\)/.test(src), `${p}: 응답 코드를 글자에 바로 넣음 — failText 로`);
    assert.ok(!/_FAIL = \{/.test(src), `${p}: 따로 둔 코드 표 — actions.js ERR 로`);
  }
});

/* ───── arch#1: 전체 설정의 세션 수는 서버가 바꾼 수 ───── */

test('arch#1 전체 설정 저장: 토스트의 세션 수는 서버가 바꾼 것 (로그와 같은 수)', async () => {
  reply = () => ({ status: 200, body: { ok: true, changed: ['sm', 'ask1', 'lim'] } });
  A.openAllDialog();
  const E = S.ui.layer;
  Object.assign(E.form, { idle: '100k' }); // 화면의 셈은 자동 압축이 켜진 세션만
  assert.ok(!E.off(E));
  A.saveAll(E);
  await tick();
  await tick();
  assert.equal(toastText(), '전체 설정 · 세션 3개');
});

/* ───── webcode#13: 위 띠의 종합 등을 키로 ───── */

test('webcode#13 단추가 아닌 role=button: Enter · Space 로 누른다 · 보통 단추는 제 일을 한다 (두 번 누르지 않게)', () => {
  let clicked = 0;
  const sync = { tagName: 'SPAN', dataset: { tab: 'sessions' }, getAttribute: (n) => (n === 'role' ? 'button' : null), click: () => clicked++ };
  let prevented = 0;
  for (const key of ['Enter', ' ']) fire('keydown', { key, target: sync, preventDefault: () => prevented++ });
  assert.equal(clicked, 2);
  assert.equal(prevented, 2, 'Space 로 화면이 내려가지 않게');
  const btn = { tagName: 'BUTTON', dataset: {}, getAttribute: () => null, click: () => clicked++ };
  fire('keydown', { key: 'Enter', target: btn, preventDefault() {} });
  const span = { tagName: 'SPAN', dataset: {}, getAttribute: () => null, click: () => clicked++ };
  fire('keydown', { key: 'Enter', target: span, preventDefault() {} });
  assert.equal(clicked, 2);
});

/* ───── 2차 리뷰: 알림의 실패 글자도 한 길 ───── */

test('알림(push.js)의 실패 글자도 failText 한 길: 알림만의 뜻은 more 표 · 알림 파일을 못 읽음(503 file) · 모르는 영문 코드는 「실패」', async () => {
  const P = await load('push.js');
  S.data.status.push.channel = 'tray'; // 로컬 모드: 시험 알림은 PC 트레이로
  for (const [error, want] of [
    ['file', '시험 알림 안 감 · 알림 파일 못 읽음'],
    ['max', '시험 알림 안 감 · 기기 가득 참'],
    ['offline', '시험 알림 안 감 · 앱 끊김'],
    ['whatever', '시험 알림 안 감 · 실패'],
  ]) {
    reply = () => ({ status: error === 'file' ? 503 : 409, body: { error } });
    await P.testPush();
    assert.equal(toastText(), want, error);
  }
  const src = require('node:fs').readFileSync(path.join(WEB, 'push.js'), 'utf8');
  assert.ok(!/const failText =/.test(src), 'push.js 에 따로 둔 실패 글자 함수 — actions.js failText 로');
  assert.match(src, /import \{[^}]*\bfailText\b[^}]*\} from '\.\/actions\.js'/);
});

/* ───── 보내기가 연결 오류로 바로 실패해도 「응답 없음」 (리뷰 2026-12-02 3절의 남은 것) ───── */

test('보내기가 연결이 끊겨 바로 실패해도(fetch TypeError) 「… · 응답 없음」 · 창을 닫는다 — 서버에 닿았을 수 있다 (전에는 「… 안 함」이라 다시 눌러 두 번 돌 수 있었다)', async () => {
  const Api = await load('api.js');
  reply = () => Promise.reject(new TypeError('Failed to fetch'));
  assert.deepEqual(await Api.postJson('api/x', {}), { ok: false, status: 0, body: { error: '응답 없음' } });
  allIdle();
  A.confirmRestart('sm');
  await S.ui.layer.run();
  assert.equal(toastText(), '세션 재시작 · session_manager · 응답 없음');
  assert.equal(S.ui.layer, null, '창을 닫는다');
  // act 에 넘긴 보내기가 던져도 답이 없는 것과 같다
  await A.act(Promise.reject(new Error('x')), '전체 설정', '전체 설정 안 함');
  assert.equal(toastText(), '전체 설정 · 응답 없음');
  // Fable 복귀 (act 를 거치지 않는 길)
  S.data.status.mode.mode = 'opus';
  A.confirmMode('fable');
  await S.ui.layer.run();
  assert.equal(toastText(), '복귀 · Fable · 응답 없음');
});

test('알림 끄기: 서버에서 이 기기를 빼는 보내기에 답이 없으면 이 기기는 그대로 둔다 (앱 연결을 끊지 않는다) · 답이 오면 끈다', async () => {
  const P = await load('push.js');
  const keep = { ...S.ui.push };
  let off = 0;
  globalThis.csmApp = { state: () => '{"enabled":true}', id: () => 'a1b2c3d4e5f6', version: () => '1.2.4', disable: () => off++ };
  try {
    Object.assign(S.ui.push, { app: true, supported: true, id: 'a1b2c3d4e5f6', busy: false }); // 꾸민 상태의 앱 기기
    reply = () => Promise.reject(new TypeError('Failed to fetch'));
    P.togglePush();
    await tick();
    await tick();
    assert.equal(toastText(), '알림 끄기 · 응답 없음');
    assert.equal(off, 0, '답이 없는데 앱 연결을 끊었다');
    assert.equal(S.ui.push.busy, false);
    reply = () => ({ status: 200, body: { ok: true } });
    P.togglePush();
    await tick();
    await tick();
    assert.equal(off, 1);
    assert.equal(toastText(), '알림 · 끔');
  } finally {
    delete globalThis.csmApp;
    Object.assign(S.ui.push, keep);
  }
});

/* ───── 전체 리뷰 2026-12-22 ───── */

const settle = async () => {
  for (let i = 0; i < 4; i++) await tick();
};
const lastPost = () => posts.at(-1);

test('전체 설정 「지금」: 모두 쉬는 줄 알고 누르면 idleSeen 을 보낸다 → 그새 일을 시작했으면(409 busy) 경고를 붙여 다시 묻고 · 적용하면 그대로 보낸다', async () => {
  allIdle();
  reply = (u, b) => (b.idleSeen ? { status: 409, body: { ok: false, error: 'busy' } } : { status: 200, body: { ok: true, changed: ['sm'] } });
  A.openAllDialog();
  Object.assign(S.ui.layer.form, { effort: 'high', apply: 'now' });
  const E = S.ui.layer;
  A.saveAll(E);
  await settle();
  assert.deepEqual([lastPost().body.idleSeen, S.ui.layer.kind, /지금 끊김/.test(S.ui.layer.detail), S.ui.layer.cancelTo === E], [true, 'confirm', true, true]);
  S.ui.layer.run();
  await settle();
  assert.deepEqual([lastPost().body.idleSeen, S.ui.layer], [undefined, null]);
  // 쉴 때 적용은 다시 볼 까닭이 없다
  A.openAllDialog();
  Object.assign(S.ui.layer.form, { effort: 'low' });
  A.saveAll(S.ui.layer);
  await settle();
  assert.equal(lastPost().body.idleSeen, undefined);
});

test('전체 설정으로 모델을 바꾸면 토스트의 세션 수는 화면의 셈 — 서버는 모드만 바꾸고 changed 를 비워 준다 (「세션 0개」)', async () => {
  reply = () => ({ status: 200, body: { ok: true, changed: [], mode: 'sonnet' } });
  A.openAllDialog();
  Object.assign(S.ui.layer.form, { model: 'sonnet' });
  A.saveAll(S.ui.layer);
  await settle();
  assert.match(toastText(), /^전체 설정 · 세션 [1-9]\d*개$/);
});

test('세션 설정 「지금」: 쉬는 줄 알고 눌렀는데 서버가 확인을 요구하면(428) 다시 묻는다 · 백그라운드 셸만 도는 세션에 명령만 넣는 것은 묻지 않는다', async () => {
  allIdle();
  reply = (u, b) => (b.confirm ? { status: 200, body: { ok: true } } : { status: 428, body: { error: 'confirm' } });
  A.openSlotDialog('sm');
  A.saveSlot('sm', { ...S.ui.layer.form, effort: 'high', apply: 'now' }, S.ui.layer);
  await settle();
  assert.deepEqual([S.ui.layer.kind, lastPost().body.confirm], ['confirm', undefined]);
  S.ui.layer.run();
  await settle();
  assert.deepEqual([lastPost().body.confirm, S.ui.layer], [true, null]);
  Object.assign(slot('sm'), { busy: true, status: 'shell', shell: 'node', live: true });
  reply = () => ({ status: 200, body: { ok: true } });
  A.openSlotDialog('sm');
  A.saveSlot('sm', { ...S.ui.layer.form, effort: 'low', apply: 'now' }, S.ui.layer);
  await settle();
  assert.equal(S.ui.layer, null, '확인 창 없이');
});

test('끄는 중 (끄기 전 압축): 스위치는 꺼짐 · 상태는 「끄는 중」 · 켜면 끄기를 거둔다 (SPEC 12.4 — 전에는 켜짐으로 보여 화면에서 거둘 수 없었다)', async () => {
  const { powerSwitch, stateWord } = await load('screens/slot.js');
  const v = Object.assign(slot('sm'), { running: true, wrapper: true, parked: true, offing: true, compacting: true, busy: true, status: 'busy', stall: null, starting: false });
  assert.match(powerSwitch(v), /aria-checked="false"/);
  assert.match(stateWord(v), /끄는 중/);
  assert.ok(M.powerTargets().on.some((x) => x.id === 'sm') && !M.powerTargets().off.some((x) => x.id === 'sm'));
  AS.togglePower('sm');
  await settle();
  assert.deepEqual([posts.map((p) => p.url), S.ui.layer], [['api/slots/sm/on'], null]);
});

test('이미 압축 중인 세션의 메뉴에는 「지금 압축」이 없다 · 「먼저 압축」은 지금도 걸린 한도만 막는다 (서버와 같게)', async () => {
  const P = await load('plan.js');
  const v = Object.assign(slot('sm'), { running: true, wrapper: true, bg: null, busy: false, status: 'idle', compacted: false, compacting: false, stopped: null, launched: { ...slot('sm').launched, model: 'opus' } });
  v.actual = { ...v.actual, ctx: 400_000 };
  S.data.status.caps = { ...S.data.status.caps, live: true, compact: true, preCompact: { minTokens: 200_000 } };
  assert.match(M.menuBody(v), /지금 압축/);
  assert.match(P.firstCompactText(v), /먼저 압축/);
  v.stopped = { fable: false };
  v.held = true;
  assert.equal(P.firstCompactText(v), '');
  v.held = false; // 한도는 풀렸다 (새 응답 전이라 「멈춤」만 남았다)
  assert.match(P.firstCompactText(v), /먼저 압축/);
  v.launched.model = 'fable';
  S.data.status.mode.limited = true;
  assert.equal(P.firstCompactText(v), '', '막혀 있는 Fable 로는 압축할 수 없다');
  v.compacting = true;
  assert.doesNotMatch(M.menuBody(v), /지금 압축/);
});

test('창 바탕: 누르기 시작한 곳도 바탕일 때만 닫는다 (입력 칸의 글자를 끌어 고르다 밖에서 놓으면 쓴 것이 사라졌다)', () => {
  const bg = { dataset: { bg: '1' }, closest: () => null };
  A.openAllDialog();
  fire('pointerdown', { target: { dataset: {}, closest: () => null } });
  fire('click', { target: bg, preventDefault() {} });
  assert.ok(S.ui.layer, '글자를 끌다 놓은 것');
  fire('pointerdown', { target: bg });
  fire('click', { target: bg, preventDefault() {} });
  assert.equal(S.ui.layer, null);
});
