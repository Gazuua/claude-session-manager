'use strict';
/* 세션 묶음 (SPEC 12.7): 묶기 · 고치기(이름 · 빠진 세션) · 옮기기 · 풀기 · 값 검사 · 「전체」 동작이 묶음 하나만 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { readJson } = require('../src/lib/store.js');
const { makeMonitor } = require('./kit.js');

function world(t) {
  const w = makeMonitor(t, {
    slots: [
      { id: 'a', title: 'a', dir: 'a' },
      { id: 'b', title: 'b', dir: 'b' },
      { id: 'c', title: 'c', dir: 'c' },
      { id: 'p', title: 'p', dir: 'p', protected: true },
    ],
  });
  return { ...w, saved: () => readJson(path.join(w.cfg.dataDir, 'slots.json'), { slots: [] }).slots };
}
const groupsOf = (w) => Object.fromEntries(w.saved().map((s) => [s.id, s.group || null]));
const evs = (w) => w.events.read({ limit: 30 }).filter((e) => e.action.startsWith('묶음')).map((e) => [e.action, e.text]);

test('묶기 · 고치기 · 옮기기 · 풀기 — slots.json · 화면 값 · 로그 · 세션 · 탭은 건드리지 않는다', async (t) => {
  const w = world(t);
  await w.mon.tick();
  assert.deepEqual(w.mon.setGroup({ name: 'hyper hq', slots: ['a', 'b'] }), { ok: true });
  assert.deepEqual(groupsOf(w), { a: 'hyper hq', b: 'hyper hq', c: null, p: null });
  await w.mon.tick();
  assert.deepEqual(w.mon.snap.slots.map((v) => v.group), ['hyper hq', 'hyper hq', null, null], '화면 값');
  // 다른 묶음으로 옮기기 (b → 작업)
  assert.deepEqual(w.mon.setGroup({ name: '작업', slots: ['b', 'c'] }), { ok: true });
  assert.deepEqual(groupsOf(w), { a: 'hyper hq', b: '작업', c: '작업', p: null });
  // 고치기: 이름 바꾸고 c 를 뺀다
  assert.deepEqual(w.mon.setGroup({ name: 'work', slots: ['b'], old: '작업' }), { ok: true });
  assert.deepEqual(groupsOf(w), { a: 'hyper hq', b: 'work', c: null, p: null });
  // 풀기
  assert.deepEqual(w.mon.setGroup({ name: null, slots: [], old: 'hyper hq' }), { ok: true });
  assert.deepEqual(groupsOf(w), { a: null, b: 'work', c: null, p: null });
  assert.equal('group' in w.saved()[0], false, '푼 슬롯은 키가 없다');
  assert.deepEqual(evs(w), [
    ['묶음 풀기', 'hyper hq'],
    ['묶음', 'work (작업) · b'],
    ['묶음', '작업 · b c'],
    ['묶음', 'hyper hq · a b'],
  ]);
  assert.deepEqual(w.calls.launches, []);
  assert.deepEqual(w.calls.kills, []);
});

test('값 검사: 이름(20자 · 「전체」 · 경로 글자) · 모르는 세션 · 빈 묶음 · 겹치는 이름 · 없는 묶음', (t) => {
  const w = world(t);
  w.mon.setGroup({ name: 'g1', slots: ['a'] });
  for (const [o, err] of [
    [{ name: '전체', slots: ['b'] }, 'name'],
    [{ name: 'a'.repeat(21), slots: ['b'] }, 'name'],
    [{ name: '../x', slots: ['b'] }, 'name'],
    [{ name: ' g', slots: ['b'] }, 'name'],
    [{ name: 'g2', slots: ['zz'] }, 'slots'],
    [{ name: 'g2', slots: [] }, 'slots'],
    [{ name: 'g2', slots: ['b', 'b'] }, 'slots'],
    [{ name: 'g1', slots: ['b'] }, 'exists'],
    [{ name: 'g3', slots: ['b'], old: 'nope' }, 'group'],
    [{ name: null, slots: [] }, 'name'],
  ])
    assert.equal(w.mon.setGroup(o).error, err, JSON.stringify(o));
  assert.deepEqual(groupsOf(w), { a: 'g1', b: null, c: null, p: null }, '거절된 것은 바꾸지 않는다');
});

test('「전체」 동작이 묶음 하나만: 설정 · 켜기 · 끄기 · 작업 명령 — 없는 묶음은 404', async (t) => {
  const w = world(t);
  w.mon.setGroup({ name: 'g', slots: ['a', 'b'] });
  await w.mon.tick();
  // 세션 일부만 든 묶음: 그 세션들에 모델을 따로 정한다 (모드는 그대로)
  const r = await w.mon.updateAllSettings({ model: 'opus', group: 'g' });
  assert.deepEqual(r, { ok: true, changed: ['a', 'b'] });
  assert.deepEqual(w.saved().map((s) => s.model), ['opus', 'opus', 'auto', 'auto']);
  assert.equal(w.state.mode, 'fable');
  assert.equal(w.events.read({ limit: 5 }).find((e) => e.kind === 'settings' && e.action.endsWith('설정')).action, 'g 설정');
  const on = w.mon.slotsOn({ group: 'g' });
  assert.deepEqual(on.done, ['a', 'b'], '켜기도 그 묶음만');
  assert.equal((await w.mon.updateAllSettings({ model: 'opus', group: 'nope' })).error, 'group');
  assert.equal(w.mon.slotsOn({ group: 'nope' }).error, 'group');
  assert.equal((await w.mon.slotsOff({ group: 'nope' })).error, 'group');
  assert.equal((await w.mon.sendCommandAll('resume', { group: 'nope' })).error, 'group');
  // 묶음 없이 = 전체: 모델은 계기판의 모델 고르기와 같다 — 따로 정해 둔 a · b 가 「자동」으로 돌아오고 모드가 바뀐다 (SPEC 7.2)
  assert.deepEqual(await w.mon.updateAllSettings({ model: 'sonnet' }), { ok: true, changed: ['a', 'b'], mode: 'sonnet' });
  assert.deepEqual(w.saved().map((s) => s.model), ['auto', 'auto', 'auto', 'auto']);
  assert.equal(w.state.mode, 'sonnet');
  // 세션을 다 품은 묶음도 전체와 같다
  w.mon.setGroup({ name: 'all', slots: ['a', 'b', 'c', 'p'] });
  assert.deepEqual(await w.mon.updateAllSettings({ model: 'opus', group: 'all' }), { ok: true, changed: [], mode: 'opus' });
  assert.deepEqual([w.state.mode, w.saved().map((s) => s.model)], ['opus', ['auto', 'auto', 'auto', 'auto']]);
});
