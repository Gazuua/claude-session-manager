'use strict';
/* 쉴 때 압축 (Claude Code 의 idleCompaction · SPEC 6.6 · 사용자 요청 2026-11-28)
 * 20만부터(Claude Code 기본) · 10만부터 · 끔 — 그 세션을 띄울 때만 (settings.json 은 그대로) · 실제로 일어나면 로그 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildConfig } = require('../src/config.js');
const { computeSpec, sameSpec, launchEnv, buildArgs } = require('../src/claude/launchspec.js');
const { newSlot, validateSlot, normAc } = require('../src/slots.js');
const { classify, reduce, emptySummary } = require('../src/claude/transcript-lines.js');
const { makeMonitor } = require('./kit.js');

const cfg = buildConfig({});
const slotWith = (autocompact) => newSlot({ id: 'a', title: 'a', dir: 'a', order: 1, autocompact });

test('값: on(기본) · 100k · off · 옛 슬롯(idle 없음)은 on · 틀린 값은 슬롯 검사에서 걸림', () => {
  assert.deepEqual(normAc({}), { enabled: true, window: 'auto', idle: 'on' });
  assert.equal(slotWith({ enabled: true, window: 'auto', idle: '100k' }).autocompact.idle, '100k');
  assert.deepEqual(validateSlot({ ...slotWith(), autocompact: { enabled: true, window: 'auto' } }, cfg), [], '옛 slots.json');
  assert.deepEqual(validateSlot({ ...slotWith(), autocompact: { enabled: true, window: 'auto', idle: '50k' } }, cfg), ['autocompact']);
});

test('띄울 때: 폴더 설정 파일로 — 끔 = idleCompaction false · 10만부터 = env 의 기준 · 자동 압축이 꺼져 있으면 쉴 때 압축도 없음 (옵션 · 환경 변수로 넘기지 않는다 · SPEC 8.3)', () => {
  const { localOf } = require('../src/claude/local-settings.js');
  const local = (ac) => localOf(computeSpec(slotWith(ac), 'fable', cfg).autocompact);
  const args = (ac) => buildArgs(computeSpec(slotWith(ac), 'fable', cfg), { newId: 'x' }, null, cfg);
  assert.deepEqual(local({}), {}, '기본(20만부터)은 아무것도 안 쓴다');
  assert.deepEqual(local({ enabled: true, window: '500k', idle: 'off' }), { idleCompaction: false, env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '500000' } });
  assert.deepEqual(local({ enabled: false, window: 'auto', idle: 'off' }), { autoCompactEnabled: false });
  assert.deepEqual(local({ enabled: true, window: 'auto', idle: '100k' }), { env: { CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS: '100000' } });
  const off = args({ enabled: true, window: '500k', idle: 'off' });
  assert.ok(!off.includes('--autocompact') && off[off.indexOf('--settings') + 1] === '{"enableWorkflows":true}', '옵션은 이 파일보다 앞서서 넘기지 않는다');
  assert.equal(launchEnv(computeSpec(slotWith({ enabled: true, window: 'auto', idle: '100k' }), 'fable', cfg)).CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS, undefined);
  assert.equal(computeSpec(slotWith({ enabled: false, window: 'auto', idle: '100k' }), 'fable', cfg).autocompact.idle, null);
});

test('적용 대기: 쉴 때 압축을 바꾸면 다르다 · 이 기능 전에 띄운 세션(사양에 idle 없음)은 기본(on)과 같다 — 배포만으로 다시 뜨지 않는다', () => {
  const now = computeSpec(slotWith({}), 'fable', cfg);
  const before = { ...now, autocompact: { enabled: true, window: 'auto' } };
  assert.equal(sameSpec(now, before), true);
  assert.equal(sameSpec(computeSpec(slotWith({ enabled: true, window: 'auto', idle: 'off' }), 'fable', cfg), before), false);
});

test('기록: compact_boundary 의 trigger idle · precompute = 쉴 때 압축 → 로그 (숫자만)', (t) => {
  const line = (trigger) => classify({ type: 'system', subtype: 'compact_boundary', timestamp: '2026-11-28T03:00:00Z', compactMetadata: { trigger, preTokens: 320000, postTokens: 41000 } });
  assert.equal(line('idle').trigger, 'idle');
  assert.equal(line('precompute').trigger, 'idle');
  assert.equal(line('auto').trigger, 'auto');
  const { mon, events } = makeMonitor(t, {});
  mon.records.onRecord({ id: 'a' }, line('idle'));
  const last = events.read({ limit: 1 })[0];
  assert.deepEqual([last.action, last.slot, last.text], ['쉴 때 압축', 'a', '320k → 41k']);
});

test('기록 (2.1.332 실제): 압축 줄은 auto · 바로 뒤 알림 줄로 쉴 때 압축을 안다 → 그 압축의 숫자로 로그 · 알림만 · 오래된 압축 · 다른 알림은 아님', (t) => {
  const boundary = (ts) => classify({ type: 'system', subtype: 'compact_boundary', timestamp: ts, compactMetadata: { trigger: 'auto', preTokens: 566107, postTokens: 17926 } });
  const note = (ts, content = 'Compacted while idle, before the prompt cache expired · turn off with "idleCompaction": false in settings.json') =>
    classify({ type: 'system', subtype: 'informational', level: 'notice', timestamp: ts, content });
  assert.deepEqual(note('2026-11-28T01:17:15.437Z'), { k: 'idleNote', t: Date.parse('2026-11-28T01:17:15.437Z') });
  assert.equal(note('2026-11-28T01:17:15Z', 'Compacted using a summary written while you were away · turn off …').k, 'idleNote');
  assert.equal(note('2026-11-28T01:17:15Z', 'Something else'), null);
  const sum = emptySummary();
  assert.equal(reduce(sum, boundary('2026-11-28T01:17:15.115Z')).trigger, 'auto');
  const r = reduce(sum, note('2026-11-28T01:17:15.437Z'));
  assert.deepEqual(r, { k: 'compact', t: Date.parse('2026-11-28T01:17:15.115Z'), trigger: 'idle', pre: 566107, post: 17926, note: true });
  assert.equal(sum.lastCompact.trigger, 'idle');
  assert.equal(reduce(sum, note('2026-11-28T01:17:16Z')).k, 'idleNote', '두 번 세지 않는다');
  const old = emptySummary();
  reduce(old, boundary('2026-11-28T01:00:00Z'));
  assert.equal(reduce(old, note('2026-11-28T01:17:15Z')).k, 'idleNote', '1분 넘게 떨어진 압축은 아님');
  assert.equal(reduce(emptySummary(), note('2026-11-28T01:17:15Z')).k, 'idleNote', '압축 없음');
  const { mon, events } = makeMonitor(t, {});
  mon.records.onRecord({ id: 'a' }, r);
  mon.records.onRecord({ id: 'a' }, { k: 'idleNote', t: 1 });
  const got = events.read({ limit: 5 }).filter((e) => e.action === '쉴 때 압축');
  assert.deepEqual(got.map((e) => e.text), ['566k → 18k']);
});

test('설정: 하나 · 전체 — 안 보낸 쉴 때 압축은 그대로 · 바꾸면 로그 · 전체는 idle 만 따로', async (t) => {
  const { mon, events } = makeMonitor(t, {});
  const id = mon.slots[0].id;
  assert.equal(mon.updateSlotSettings(id, { autocompact: { enabled: true, window: 'auto', idle: '100k' } }).changed, true);
  assert.match(events.read({ limit: 1 })[0].text, /쉴 때 압축 10만부터/);
  mon.updateSlotSettings(id, { autocompact: { enabled: true, window: '500k' } }); // PC 표의 고르기 칸 (idle 안 보냄)
  assert.equal(mon.slots.find((s) => s.id === id).autocompact.idle, '100k', '그대로');
  const r = await mon.updateAllSettings({ idle: 'off', apply: 'idle' });
  assert.equal(r.ok, true);
  assert.ok(mon.slots.every((s) => s.autocompact.idle === 'off'));
  assert.equal(mon.slots.find((s) => s.id === id).autocompact.window, '500k', '기준은 세션마다 그대로');
  assert.match(events.read({ limit: 1 })[0].text, /쉴 때 압축 끔/);
  assert.equal((await mon.updateAllSettings({ idle: '1m' })).status, 400);
});

test('전체 설정의 쉴 때 압축: 자동 압축이 꺼진 세션은 견주지 않는다 — 바뀐 세션 · 적용 대기에 안 든다 (화면의 셈 · launchspec 과 같다 · 리뷰 2026-12-02)', async (t) => {
  const { mon } = makeMonitor(t, { slots: [{ id: 'a', title: 'a', dir: 'a' }, { id: 'b', title: 'b', dir: 'b', autocompact: { enabled: false, window: 'auto' } }] });
  assert.equal(mon.slots.find((s) => s.id === 'b').autocompact.enabled, false);
  const r = await mon.updateAllSettings({ idle: '100k', apply: 'idle' });
  assert.deepEqual(r.changed, ['a']);
  assert.equal((mon.state.slots.b || {}).pendingReason, undefined, '꺼진 세션에 적용 대기 이유를 적지 않는다');
  // 자동 압축을 켜면서 쉴 때 압축을 고르면 그 세션도 바뀐다
  const r2 = await mon.updateAllSettings({ autocompact: { enabled: true, window: 'auto', idle: '100k' } });
  assert.deepEqual(r2.changed, ['b']);
});
