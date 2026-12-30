'use strict';
/* 탭 자리 (SPEC 14.16 · 사용자 요청 2026-12-30): 언제 옮기나(engine/tab-order.js) · 도우미에 묻기(win/focus.js arrangeTabs) — 누르는 것은 test/helper.test.js
 * 실제 창은 건드리지 않는다 — 도우미는 가짜다 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { arrangeTabs } = require('../src/win/focus.js');
const { makeMonitor } = require('./kit.js');

const SLOTS = ['a', 'b', 'c'].map((id) => ({ id, title: id, dir: id }));
/** 감시 + 가짜 도우미: answers = 차례로 줄 답 · asked = 물은 순서들 · waits = 다시 묻기까지 (진짜 타이머는 걸지 않는다) */
function world(t, { answers = [], tabs = ['a', 'b', 'c'], ...over } = {}) {
  const asked = [];
  const w = makeMonitor(t, { slots: SLOTS, config: { dryRun: false }, arrange: async (items) => (asked.push(items.map((x) => (x.name ? `${x.title}(${x.name})` : x.title)).join(' ')), answers.length ? answers.shift() : { result: 'ok', moves: 0, missing: 0 }), ...over });
  const o = w.mon.tabOrder;
  const waits = [];
  o.soon = (ms = 1000) => waits.push(ms);
  const show = (ids) => (w.mon.snap = { slots: w.mon.slots.map((s) => ({ id: s.id, tab: ids.includes(s.id) })) });
  show(tabs);
  const log = () => w.events.read({ limit: 50 }).filter((e) => /^탭 정렬/.test(e.action)).map((e) => `${e.level === 'warn' ? '! ' : ''}${e.action} · ${e.text}`);
  return { ...w, o, asked, waits, show, log };
}
const ok = (moves, missing = 0) => ({ result: 'ok', moves, missing });

test('순서를 바꾸면 떠 있는 탭도 새 순서로 — 탭이 없는 슬롯은 빼고 · 세션 이름을 같이 · 옮긴 만큼 로그 한 줄', async (t) => {
  const w = world(t, { tabs: ['a', 'c'], answers: [ok(1)] });
  w.mon.lastBySlot = new Map([['c', { pid: 1, name: '내 세션' }]]);
  assert.equal(w.mon.reorderSlots(['c', 'b', 'a']).ok, true);
  assert.deepEqual(w.waits, [0], '바로 해 본다');
  await w.o.run();
  assert.deepEqual(w.asked, ['c(내 세션) a']);
  assert.deepEqual(w.log(), ['탭 정렬 · 1칸']);
  assert.equal(w.o.job, null);
  await w.o.run();
  assert.equal(w.asked.length, 1, '한 번 맞추면 더 견주지 않는다 (터미널에서 끌어 옮긴 탭을 되돌리지 않는다)');
  w.mon.reorderSlots(['c', 'b', 'a']);
  assert.equal(w.o.job, null, '바뀐 것이 없으면 묻지 않는다');
});

test('이미 맞으면 로그도 없다 · 탭이 하나면 묻지도 않는다', async (t) => {
  const w = world(t);
  w.o.want();
  await w.o.run();
  assert.deepEqual([w.asked.length, w.log()], [1, []]);
  w.show(['a']);
  w.o.want();
  await w.o.run();
  assert.deepEqual([w.asked.length, w.o.job], [1, null]);
});

test('손을 쓰는 중(busy)이면 다시 묻는다: 1분까지 1초마다 · 그 뒤에는 점검 때 · 하다 멈추면(more) 이어서 · 칸 수는 더한다', async (t) => {
  const w = world(t, { answers: [{ result: 'busy' }, { result: 'more', moves: 2, missing: 0 }, { result: 'busy' }, ok(3)] });
  w.o.want();
  w.waits.length = 0;
  await w.o.run();
  await w.o.run();
  assert.deepEqual(w.waits, [1000, 1000]);
  w.setNow(w.getNow() + 61_000);
  await w.o.run();
  assert.deepEqual(w.waits, [1000, 1000], '오래된 것은 점검이 부른다');
  assert.ok(w.o.job, '잊지 않는다');
  w.o.tick();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(w.log(), ['탭 정렬 · 5칸']);
});

test('새 탭을 열면 뜬 뒤에 제자리로: 띄우는 중 · 다시 만들기 · 교체 중에는 기다린다 · 아직 못 찾는 탭은 1분까지 다시', async (t) => {
  const w = world(t, { answers: [ok(0, 1), ok(2), ok(0, 1)] });
  await w.mon.launch(w.cfg, [w.mon.slots[1]]);
  assert.ok(w.o.job, '탭을 띄우면 맞춘다');
  await w.o.run();
  assert.equal(w.asked.length, 0, '아직 안 닿은 탭이 있다');
  w.mon.launchedAt.clear();
  for (const k of ['recreate', 'cutover']) {
    w.mon[k].running = true;
    await w.o.run();
    assert.equal(w.asked.length, 0, k);
    w.mon[k].running = false;
  }
  w.waits.length = 0;
  await w.o.run();
  assert.deepEqual([w.waits, !!w.o.job], [[3000], true], '이름이 아직 없는 새 탭');
  await w.o.run();
  assert.deepEqual([w.log(), w.o.job], [['탭 정렬 · 2칸'], null]);
  w.o.want();
  w.setNow(w.getNow() + 61_000);
  await w.o.run();
  assert.equal(w.o.job, null, '1분이 지나도 못 찾으면 그 탭은 둔다');
});

test('못 하는 PC: 탭 메뉴에 없으면 바로 · 도우미가 답이 없으면 세 번 뒤에 그만둔다 — 경고(폰 알림)는 아니다', async (t) => {
  const w = world(t, { answers: [{ result: 'nomenu' }, null, { result: 'error', why: 'error x' }, null] });
  w.o.want();
  await w.o.run();
  assert.deepEqual([w.log(), w.o.job], [['탭 정렬 안 됨 · 탭 메뉴에 「탭 이동」 없음'], null]);
  w.o.want();
  for (let i = 0; i < 3; i++) await w.o.run();
  assert.equal(w.o.job, null);
  assert.deepEqual(w.log().sort(), ['탭 정렬 안 됨 · 도우미 응답 없음', '탭 정렬 안 됨 · 탭 메뉴에 「탭 이동」 없음']);
});

test('옮기는 사이 순서를 또 바꾸면 새 순서로 한 번 더', async (t) => {
  let release;
  const asked = [];
  const w = world(t, { arrange: (items) => (asked.push(items.map((x) => x.title).join('')), new Promise((r) => (release = r))) });
  w.mon.reorderSlots(['b', 'a', 'c']);
  const p = w.o.run();
  w.mon.reorderSlots(['c', 'b', 'a']);
  await w.o.run();
  assert.deepEqual(asked, ['bac'], '한 번에 하나');
  release(ok(1));
  await p;
  assert.ok(w.o.job, '새 순서가 남아 있다');
  const q = w.o.run();
  release(ok(2));
  await q;
  assert.deepEqual([asked, w.log()], [['bac', 'cba'], ['탭 정렬 · 3칸']]);
});

test('dry-run · 도우미가 없으면 꺼짐: 단추도 없다 (caps.arrange) · 부르면 409', async (t) => {
  const on = world(t);
  await on.mon.tick();
  assert.equal(on.mon.snap.caps.arrange, true);
  assert.deepEqual(on.mon.arrangeTabs(), { ok: true });
  for (const w of [world(t, { config: { dryRun: true } }), makeMonitor(t, { slots: SLOTS, config: { dryRun: false } })]) {
    await w.mon.tick();
    assert.equal(w.mon.snap.caps.arrange, false);
    assert.equal(w.mon.arrangeTabs().status, 409);
    w.mon.reorderSlots(['c', 'b', 'a']);
    assert.equal(w.mon.tabOrder.job, null);
  }
});

test('win/focus.js arrangeTabs: 이름을 골라 도우미에 묻는다 · 모르는 답 · 못 물음은 error 와 까닭 · 이상한 이름은 묻지 않는다', async () => {
  const asked = [];
  let answer = { result: 'ok', moves: 3, missing: 1 };
  const helper = { ask: async (...a) => (asked.push(a), answer), lastError: '', why: 'arrange 답 없음' };
  const items = [{ title: 'a', name: null }, { title: 'b-1', name: ' 내 세션 ' }];
  assert.deepEqual(await arrangeTabs(items, { helper }), answer);
  assert.deepEqual(asked, [['arrange', { items: [{ title: 'a', name: null }, { title: 'b-1', name: '내 세션' }], idleMs: 2000 }, 10_000]]);
  for (const result of ['more', 'busy', 'nomenu']) {
    answer = { result, moves: 0, missing: 0 };
    assert.equal((await arrangeTabs(items, { helper })).result, result);
  }
  answer = null;
  assert.deepEqual(await arrangeTabs(items, { helper }), { result: 'error', moves: 0, missing: 0, why: 'arrange 답 없음' });
  helper.lastError = '탭이 그새 바뀜';
  assert.equal((await arrangeTabs(items, { helper })).why, '탭이 그새 바뀜');
  const n = asked.length;
  assert.equal((await arrangeTabs([{ title: 'a b' }], { helper })).result, 'error');
  assert.equal((await arrangeTabs([], { helper })).result, 'error');
  assert.equal(asked.length, n);
});
