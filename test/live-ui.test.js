'use strict';
/* 실시간 입력에 맞춘 화면 (SPEC 8.3 · 14.4 · 사용자 요청 2026-12-04 「실시간 입력 가능해졌으니 ui&ux도 그에 맞게」)
 *   - 서버가 세션마다 알려 준다: 명령을 넣어 바꿀 수 있는가 (v.live) — 화면이 「적용」과 「다시 시작」을 가른다
 *   - 사용자가 누른 일을 명령으로 넣을 때는 잠깐(3초)만 쉬면 된다 (끊을 일이 없다) — 다시 띄우는 일 · 자동 전환은 idleDebounceSec
 *   - 「쉴 때 · 지금」은 물을 까닭이 있을 때만 (다시 띄워야 하는 세션 · 작업 중인 세션의 모델) · 다시 띄우기 · 끄기 전의 압축을 확인 창에
 * 화면은 가짜 문서 위에서 눌러 본다 (test/web-actions.test.js 와 같은 방식) */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { sessionFile, writeJsonl, transcriptPath, uuid, L } = require('./helpers.js');
const { makeMonitor } = require('./kit.js');
const { slotView } = require('../src/engine/views.js');
const { buildConfig } = require('../src/config.js');
const { LIVE_IDLE_MS } = require('../src/engine/when.js');
const fx = require('../tools/ui-compare/fixture.js');

/* ───── 서버 ───── */

const T0 = Date.parse('2026-12-05T06:00:00Z');
const WSTART = '134409000000000200';
const AC = { enabled: true, window: 'auto', idle: 'on' };
const LIVE = { modelKey: 'fable', model: 'fable', effort: null, autocompact: AC, ultracode: false, live: 1 };
const typed = (calls) => calls.inputs.map(([, o]) => (o.esc ? 'ESC' : o.text));

/** 슬롯 a: 래퍼 탭(200)의 claude(100) · idleFor 전부터 쉬는 중 */
function world(t, { launched = LIVE, idleFor = 3600e3, config = {} } = {}) {
  const procs = new Map([[200, { start: WSTART, name: 'node', ppid: 1, cmdline: 'node C:\\csm\\bin\\tab.js --slot a' }]]);
  const w = makeMonitor(t, {
    slots: [{ id: 'a', title: 'a', dir: 'a' }],
    config: { dryRun: false, compactEnabled: true, restartGapSec: 0, liveInput: true, idleDebounceSec: 45, ...config },
    now: T0,
    state: { mode: 'fable' },
    ppid: (pid) => (procs.get(pid) || {}).ppid ?? 1,
    procQuery: async (pids) => new Map(pids.filter((p) => procs.has(p)).map((p) => [p, procs.get(p)])),
  });
  w.mon.sleepFn = async () => {};
  const sid = uuid();
  const cwd = path.join(w.ws, 'a');
  writeJsonl(transcriptPath(w.home, cwd, sid), [L.assistant(T0 - 3600e3, 'claude-fable-5-2', { cc: 0, cr: 50_000 })]);
  w.state.slots.a = { wrapperPid: 200, wrapperStart: WSTART, sessionId: sid, launchedSpec: launched };
  procs.set(100, { start: '134409000000000100', name: 'claude', ppid: 200 });
  sessionFile(w.home, { pid: 100, sessionId: sid, cwd, status: 'idle', startedAt: T0 - 7200e3, procStart: '134409000000000100', extra: { statusUpdatedAt: T0 - idleFor, updatedAt: T0 - idleFor } });
  w.mon.report({ slot: 'a', event: 'claude-start', wrapperPid: 200, claudePid: 100 });
  w.state.slots.a.launchedSpec = launched;
  return { ...w, view: () => w.mon.viewById('a'), advance: (ms) => w.setNow(w.getNow() + ms) };
}

test('명령을 넣을 수 있는 세션인가 (v.live): 이 방식으로 띄운 관리 탭의 세션만 — 설정이 꺼져 있거나 · 전에 띄운 세션 · 백그라운드로 넘어간 세션은 아니다', () => {
  const slot = { id: 'a', title: 'a', dir: 'a', order: 1, model: 'auto', effort: 'auto', autocompact: AC };
  const ent = { pid: 100, sessionId: uuid(), status: 'idle', startedAt: 1000 };
  const view = (cfg, ls, o = {}) => slotView({ slot, ent, live: { alive: true, verified: true, ppid: 200 }, wrapperAlive: true, st: { wrapperPid: 200, claudePid: 100, launchedSpec: ls }, mode: 'fable', cfg, ...o });
  const on = buildConfig({ workspace: 'C:\\w', dryRun: true, liveInput: true });
  const off = buildConfig({ workspace: 'C:\\w', dryRun: true, liveInput: false });
  assert.equal(view(on, LIVE).live, true);
  assert.equal(view(off, LIVE).live, false, '설정 liveInput 이 꺼져 있다');
  assert.equal(view(on, { ...LIVE, live: undefined }).live, false, '이 방식 전에 띄운 세션 (한 번 다시 떠야 된다)');
  assert.equal(view(on, LIVE, { bg: 'tab' }).live, false, '백그라운드로 넘어간 세션은 다시 띄운다');
  assert.equal(slotView({ slot, ent, live: { alive: true, verified: true, ppid: 1 }, st: { launchedSpec: LIVE }, mode: 'fable', cfg: on }).live, false, '기존 탭');
  assert.equal(slotView({ slot, mode: 'fable', cfg: on }).live, false, '꺼진 세션');
});

test('사용자가 「쉴 때」로 바꾼 모델은 잠깐만 쉬면 넣는다: 방금 쉰 세션도 3초 뒤에 /model — 45초(idleDebounceSec)를 기다리지 않는다', async (t) => {
  const x = world(t, { idleFor: 1000 }); // 1초 전에 응답이 끝났다
  await x.mon.tick();
  assert.deepEqual([x.view().live, x.mon.snap.caps.live], [true, true]);
  assert.equal(x.mon.updateSlotSettings('a', { model: 'opus', apply: 'idle' }).ok, true);
  await x.mon.tick();
  await x.mon.tick();
  assert.deepEqual(typed(x.calls), [], '막 끝난 순간에는 넣지 않는다');
  x.advance(LIVE_IDLE_MS);
  await x.mon.tick();
  await x.mon.tick();
  assert.equal(typed(x.calls)[0], '/model opus', '3초 쉬었다 → 넣는다');
  assert.deepEqual(x.calls.kills, []);
});

test('다시 띄우는 일 · 자동 전환은 전과 같이 충분히 쉴 때까지: 재시작 단추(쉴 때) · 이 방식 전에 띄운 세션의 설정 변경', async (t) => {
  // 재시작 단추 — 명령을 넣을 수 있는 세션이어도 끄는 일이다
  const x = world(t, { idleFor: 1000 });
  await x.mon.tick();
  assert.equal(x.mon.requestRestart('a', {}).ok, true);
  x.advance(LIVE_IDLE_MS + 1000);
  await x.mon.tick();
  await x.mon.tick();
  assert.deepEqual([x.calls.kills, typed(x.calls)], [[], []], '5초 쉰 것으로는 끄지 않는다');
  x.advance(45_000);
  await x.mon.tick();
  await x.mon.tick();
  assert.deepEqual(x.calls.kills, [100]);
  // 이 방식 전에 띄운 세션: 설정 변경은 다시 띄우는 일 → 45초
  const y = world(t, { idleFor: 1000, launched: { ...LIVE, live: undefined } });
  await y.mon.tick();
  assert.equal(y.view().live, false);
  y.mon.updateSlotSettings('a', { effort: 'high', apply: 'idle' });
  y.advance(LIVE_IDLE_MS + 1000);
  await y.mon.tick();
  await y.mon.tick();
  assert.deepEqual(y.calls.kills, []);
  y.advance(45_000);
  await y.mon.tick();
  await y.mon.tick();
  assert.deepEqual([y.calls.kills, typed(y.calls)], [[100], []]);
});

/* ───── 화면 ───── */

const WEB = path.join(__dirname, '..', 'web', 'js');
const els = new Map();
const fakeEl = () => ({ innerHTML: '', textContent: '', className: '', dataset: {}, classList: { add() {}, remove() {}, toggle() {} }, querySelector: () => null, querySelectorAll: () => [], focus() {}, getAttribute: () => null, setAttribute() {}, removeAttribute() {} });
const elOf = (id) => (els.has(id) ? els.get(id) : els.set(id, fakeEl()).get(id));
const posts = [];
let S, A, AS, P, D;
test.before(async () => {
  const warn = process.emitWarning;
  process.emitWarning = (w, ...rest) => (/Module type of .*web[\\/]js/.test(String(w)) ? undefined : warn.call(process, w, ...rest));
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => null, setItem() {}, removeItem() {} } });
  globalThis.window = globalThis;
  globalThis.hqIcon = (n) => `<i class="hqi i-${n}"></i>`;
  globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });
  globalThis.addEventListener = () => {};
  globalThis.location = { hash: '#sessions', href: '' };
  globalThis.document = { getElementById: elOf, documentElement: fakeEl(), activeElement: null, hidden: false, contains: () => false, querySelector: () => null, querySelectorAll: () => [], addEventListener() {} };
  globalThis.fetch = async (url, o = {}) => {
    if (o.method === 'POST') posts.push({ url, body: JSON.parse(o.body) });
    return { ok: true, status: 200, json: async () => (o.method === 'POST' ? { ok: true } : url.startsWith('api/status') ? S.data.status : { events: [] }) };
  };
  const load = (f) => import(pathToFileURL(path.join(WEB, f)).href);
  S = await load('state.js');
  A = await load('actions.js');
  AS = await load('actions-slots.js');
  P = await load('plan.js');
  D = await load('dialogs.js');
});
/** 꾸민 상태: 관리 탭으로 떠 있는 세션 가운데 앞의 둘은 명령을 넣는 세션(live) · 나머지는 다시 띄울 세션 */
function setup() {
  Object.assign(S.ui, { layer: null, menu: null, group: null, picking: false, picks: [] });
  const s = fx.status();
  s.caps.live = true;
  s.caps.preCompact = { minTokens: 200_000 };
  const run = s.slots.filter((v) => v.running && v.wrapper);
  run.forEach((v, i) => (v.live = i < 2));
  S.data.status = s;
  posts.length = 0;
  return { s, run, live: run.slice(0, 2), rest: run.slice(2) };
}
const tick = () => new Promise((r) => setImmediate(r));

test('모델 전환 확인 창: 명령을 넣는 세션은 「적용」 · 그 밖은 「다시 시작」 — 다 다시 뜨는 것처럼 말하지 않는다', () => {
  const { s, run } = setup();
  for (const v of run) v.model = 'auto';
  const auto = s.slots.filter((v) => v.model === 'auto' && v.wrapper);
  const live = auto.filter((v) => v.live).length;
  const re = auto.length - live;
  assert.ok(live > 0 && re > 0, '꾸민 데이터에 둘 다 있다');
  assert.ok(P.modeDetail('sonnet').startsWith(`세션 <span class="num">${live}</span>개 적용 · <span class="num">${re}</span>개 다시 시작 · 쉴 때부터`), P.modeDetail('sonnet'));
  for (const v of auto) v.live = true;
  assert.ok(P.modeDetail('sonnet').startsWith(`세션 <span class="num">${auto.length}</span>개 적용 · 쉴 때부터`));
  for (const v of auto) v.live = false;
  assert.ok(P.modeDetail('sonnet').startsWith(`세션 <span class="num">${auto.length}</span>개 다시 시작 · 쉴 때부터`));
  A.confirmMode('sonnet');
  assert.equal(S.ui.layer.detail, P.modeDetail('sonnet'), '확인 창의 영향 줄');
});

test('전체 설정의 요약: 「세션 n개 적용 · m개 다시 시작」 · 떠 있는 세션에 닿지 않으면 「켤 때부터」', () => {
  const { s, live, rest } = setup();
  const off = s.slots.find((v) => !v.running);
  const KEEP = D.KEEP;
  const form = (o) => ({ model: KEEP, effort: KEEP, ac: KEEP, idle: KEEP, uc: KEEP, apply: 'idle', ...o });
  // 고른 세션들: 명령을 넣는 세션 둘 + 다시 띄울 세션 하나 + 꺼진 세션 하나
  Object.assign(S.ui, { picking: true, picks: [live[0].id, live[1].id, rest[0].id, off.id] });
  for (const v of [...live, rest[0], off]) v.effort = 'auto';
  const sum = P.allSummary(form({ effort: 'low' }));
  assert.match(sum, /세션 <span class="num">2<\/span>개 적용 · <span class="num">1<\/span>개 다시 시작 · 쉴 때부터/, sum);
  assert.equal(P.allChanged(form({ effort: 'low' })).length, 4, '꺼진 세션도 설정은 바뀐다');
  S.ui.picks = [off.id];
  assert.match(P.allSummary(form({ effort: 'low' })), /<br>켤 때부터$/);
  S.ui.picks = [live[0].id];
  assert.match(P.allSummary(form({ effort: 'low', apply: 'now' })), /세션 <span class="num">1<\/span>개 적용 · 지금/);
  assert.equal(P.allSummary(form({})), '바뀌는 세션 없음');
});

test('「쉴 때 · 지금」은 물을 까닭이 있을 때만: 명령을 넣는 세션 · 꺼진 세션은 고르면 바로 보낸다 — 작업 중인 세션의 모델 · 다시 띄울 세션만 묻는다', async () => {
  const { s, live, rest } = setup();
  const [idle] = live;
  Object.assign(idle, { busy: false, status: 'idle', effort: 'auto' });
  assert.equal(P.asksWhen(idle), false);
  A.pickSetting(idle.id, 'effort', 'high');
  await tick();
  assert.equal(S.ui.layer, null, '팝업 없이');
  assert.deepEqual([posts[0].url, posts[0].body.effort, posts[0].body.apply], [`api/slots/${idle.id}/settings`, 'high', 'idle']);
  // 작업 중인 세션: effort 는 끊지 않고 바로 들어간다 → 묻지 않는다 (사용자 지적 2026-12-31 — 「굳이 중지하고 명령어 칠 필요 없는데」)
  const busy = live[1];
  Object.assign(busy, { busy: true, status: 'busy', effort: 'auto', shell: null, model: 'auto' });
  busy.actual.ctx = 50_000;
  assert.equal(P.asksWhen(busy), false);
  posts.length = 0;
  A.pickSetting(busy.id, 'effort', 'high');
  await tick();
  assert.deepEqual([S.ui.layer, posts.length], [null, 1]);
  // 모델은 묻는다: 지금 = 하던 일부터 새 모델 · 쉴 때 = 하던 일은 지금 모델로 — 「지금」이어도 끊기지 않으니 경고 창은 없다
  const other = busy.launched.model === 'sonnet' ? 'opus' : 'sonnet';
  A.pickSetting(busy.id, 'model', other);
  assert.equal(S.ui.layer.kind, 'pop');
  S.ui.layer.apply = 'now';
  posts.length = 0;
  S.ui.layer.run();
  await tick();
  assert.deepEqual([S.ui.layer, posts.length, posts[0].body.apply], [null, 1, 'now']);
  // 먼저 압축할 만큼 문맥이 크면 어느 쪽이든 차례가 끝난 뒤다 → 묻지 않는다
  busy.actual.ctx = 500_000;
  assert.equal(P.asksWhen(busy, other), false);
  busy.actual.ctx = 50_000;
  // 다시 띄워야 하는 세션 (이 방식 전에 띄움): 쉬고 있어도 묻는다
  const old = rest[0];
  Object.assign(old, { busy: false, status: 'idle', effort: 'auto' });
  A.pickSetting(old.id, 'effort', 'high');
  assert.equal(S.ui.layer.kind, 'pop');
  S.ui.layer = null;
  // 꺼진 세션: 켤 때 그 설정으로 뜬다 → 바로
  const off = s.slots.find((v) => !v.running);
  off.effort = 'auto';
  posts.length = 0;
  A.pickSetting(off.id, 'effort', 'high');
  await tick();
  assert.deepEqual([S.ui.layer, posts.length], [null, 1]);
  // 세션 하나의 설정 창도 같다: 「적용」 줄은 물을 때만
  const html = (v, model = v.model) => {
    A.openSlotDialog(v.id);
    S.ui.layer.form.model = model;
    return D.layerHtml(S.ui.layer);
  };
  assert.ok(!/<span>적용<\/span>/.test(html(idle)), '쉬고 있는 명령 넣기 세션');
  assert.ok(!/<span>적용<\/span>/.test(html(off)), '꺼진 세션');
  assert.ok(!/<span>적용<\/span>/.test(html(busy)), '작업 중이어도 모델이 그대로면');
  assert.ok(/<span>적용<\/span>/.test(html(busy, other)) && /<span>적용<\/span>/.test(html(old)));
});

test('다시 띄우기 · 끄기 확인 창: 문맥이 큰 쉬는 세션은 「먼저 압축 434k」 (SPEC 8.3) — 작은 문맥 · 작업 중 · 명령을 못 넣는 세션은 없다', () => {
  const { live, rest } = setup();
  const [v] = live;
  Object.assign(v, { busy: false, status: 'idle', compacted: false, compacting: false, stopped: null, actual: { ...v.actual, ctx: 434_000 } });
  assert.equal(P.firstCompactText(v), ' · 먼저 압축 <span class="num">434k</span>');
  A.confirmRestart(v.id);
  assert.equal(S.ui.layer.detail(S.ui.layer), '띄운 프로그램도 종료 · 먼저 압축 <span class="num">434k</span>');
  S.ui.layer = null;
  AS.confirmOff(v.id);
  assert.equal(S.ui.layer.detail(S.ui.layer), '띄운 프로그램도 종료 · 먼저 압축 <span class="num">434k</span>');
  S.ui.layer = null;
  assert.equal(P.firstCompactText({ ...v, actual: { ...v.actual, ctx: 150_000 } }), '', '기준(20만)보다 작다');
  assert.equal(P.firstCompactText({ ...v, busy: true }), '', '작업 중이면 끊고 바로 한다');
  assert.equal(P.firstCompactText({ ...v, compacted: true }), '', '방금 압축했다');
  assert.equal(P.firstCompactText({ ...rest[0], busy: false, actual: { ctx: 434_000 } }), '', '명령을 넣을 수 없는 세션');
});
