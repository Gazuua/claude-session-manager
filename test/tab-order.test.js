'use strict';
/* 탭 자리 (SPEC 14.16 · 사용자 요청 2026-12-30): 언제 옮기나(engine/tab-order.js) · 도우미와 주고받기(win/focus.js arrange) · 누르는 것(bin/tab-order.cs)
 * 실제 창은 건드리지 않는다 — 도우미는 가짜다 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { FocusServer } = require('../src/win/focus.js');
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

test('FocusServer.arrange: 한 줄로 묻고 답을 읽는다 · 탭으로 가기와 한 줄에 선다 · 이상한 이름은 묻지 않는다', async () => {
  const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough() });
  const lines = [];
  child.stdin.on('data', (d) => lines.push(...String(d).trim().split('\n')));
  const s = new FocusServer({ script: 'x.ps1', spawnFn: () => child });
  const soon = () => new Promise((r) => setTimeout(r, 15));
  const say = async (l) => (child.stdout.write(`${l}\n`), soon());
  s.warm();
  await say('ready');
  const b64 = Buffer.from('내, 세션:1').toString('base64');
  const a = s.arrange([{ title: 'a', name: null }, { title: 'b-1', name: '내, 세션:1' }], 2000);
  const f = s.ask('a');
  await soon();
  assert.deepEqual(lines, [`1\t@arrange\ta:,b-1:${b64}\t2000`], '앞의 것이 끝난 뒤에 다음 것');
  await say('1\tok 3 1');
  assert.deepEqual(await a, { result: 'ok', moves: 3, missing: 1 });
  assert.equal(lines[1], '2\ta\t\t0');
  await say('2\tok');
  assert.equal(await f, 'ok');
  for (const [line, want] of [['more 2 0', { result: 'more', moves: 2, missing: 0 }], ['busy', { result: 'busy', moves: 0, missing: 0, why: 'busy' }], ['nomenu', { result: 'nomenu', moves: 0, missing: 0, why: 'nomenu' }], ['error tab changed', { result: 'error', moves: 0, missing: 0, why: 'error tab changed' }]]) {
    const p = s.arrange([{ title: 'a' }, { title: 'b' }]);
    await soon();
    await say(`${lines.at(-1).split('\t')[0]}\t${line}`);
    assert.deepEqual(await p, want);
  }
  const n = lines.length;
  assert.equal((await s.arrange([{ title: 'a b' }])).result, 'error');
  assert.equal((await s.arrange([])).result, 'error');
  assert.equal(lines.length, n);
  s.close();
});

test('bin/tab-order.cs: 입력을 보내지 않는다 · 이름이 꼭 같은 「탭 이동 › 왼쪽으로 이동」만 누른다 · 손이 멎었을 때만', () => {
  const cs = fs.readFileSync(path.join(__dirname, '..', 'bin', 'tab-order.cs'), 'utf8');
  assert.equal(cs.charCodeAt(0), 0xfeff, 'BOM — Windows PowerShell 5.1 이 메뉴 이름(한글)을 바르게 읽게');
  assert.doesNotMatch(cs, /SendInput|SendKeys|keybd_event|mouse_event|SetCursorPos|PostMessage|SendMessage|WriteConsoleInput/);
  assert.match(cs, /MOVE = \{ "탭 이동", "Move tab" \}/);
  assert.match(cs, /LEFT = \{ "왼쪽으로 이동", "Move left" \}/);
  assert.deepEqual([...cs.matchAll(/\.Invoke\(\)|\.Expand\(\)/g)].length, 2, '누르는 곳은 둘뿐');
  assert.match(cs, /WaitItem\(win, MOVE\)[^\n]*\.Expand\(\);\s+\(\(InvokePattern\)WaitItem\(win, LEFT\)[^\n]*\.Invoke\(\);/);
  assert.doesNotMatch(cs, /ClosePattern|\.Close\(|닫기"|"Close/, '탭을 닫는 길이 없다');
  assert.match(cs, /if \(!Quiet\(idleMs\)\) return "busy";/);
  const ps = fs.readFileSync(path.join(__dirname, '..', 'bin', 'focus-tab.ps1'), 'utf8');
  assert.match(ps, /\$f\[1\] -ceq '@arrange'/);
  assert.match(ps, /\$Spec -cnotmatch '\^\[A-Za-z0-9_-\]\{1,40\}:\[A-Za-z0-9\+\/=\]\{0,700\}\(,/, '받은 글자를 다시 검사');
});
