'use strict';
/* 쉴 때 압축 (Claude Code 의 idleCompaction · SPEC 6.6 · 사용자 요청 2026-11-28)
 * 20만부터(Claude Code 기본) · 10만부터 · 끔 — 그 세션을 띄울 때만 (settings.json 은 그대로) · 실제로 일어나면 로그 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildConfig } = require('../src/config.js');
const { computeSpec, sameSpec, launchEnv, buildArgs } = require('../src/claude/launchspec.js');
const { newSlot, validateSlot, normAc } = require('../src/slots.js');
const { classify } = require('../src/claude/transcript-lines.js');
const { makeMonitor } = require('./kit.js');

const cfg = buildConfig({});
const slotWith = (autocompact) => newSlot({ id: 'a', title: 'a', dir: 'a', order: 1, autocompact });

test('값: on(기본) · 100k · off · 옛 슬롯(idle 없음)은 on · 틀린 값은 슬롯 검사에서 걸림', () => {
  assert.deepEqual(normAc({}), { enabled: true, window: 'auto', idle: 'on' });
  assert.equal(slotWith({ enabled: true, window: 'auto', idle: '100k' }).autocompact.idle, '100k');
  assert.deepEqual(validateSlot({ ...slotWith(), autocompact: { enabled: true, window: 'auto' } }, cfg), [], '옛 slots.json');
  assert.deepEqual(validateSlot({ ...slotWith(), autocompact: { enabled: true, window: 'auto', idle: '50k' } }, cfg), ['autocompact']);
});

test('띄울 때: 끔 = 그 세션에만 --settings {"idleCompaction":false} · 10만부터 = 그 claude 의 환경 변수 · 자동 압축이 꺼져 있으면 쉴 때 압축도 없음', () => {
  const args = (ac) => buildArgs(computeSpec(slotWith(ac), 'fable', cfg), { newId: 'x' }, null, cfg);
  assert.ok(!args({}).includes('--settings'), '기본(20만부터)은 아무것도 안 넘긴다');
  const off = args({ enabled: true, window: '500k', idle: 'off' });
  assert.equal(off[off.indexOf('--settings') + 1], '{"idleCompaction":false}');
  assert.equal(off[off.indexOf('--autocompact') + 1], '500k');
  assert.equal(args({ enabled: false, window: 'auto', idle: 'off' })[args({ enabled: false, idle: 'off' }).indexOf('--settings') + 1], '{"autoCompactEnabled":false}');
  const spec100 = computeSpec(slotWith({ enabled: true, window: 'auto', idle: '100k' }), 'fable', cfg);
  assert.equal(launchEnv(spec100).CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS, '100000');
  assert.equal(launchEnv(computeSpec(slotWith({}), 'fable', cfg)).CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS, undefined);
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

test('설정: 하나 · 전체 — 안 보낸 쉴 때 압축은 그대로 · 바꾸면 로그 · 전체는 idle 만 따로', (t) => {
  const { mon, events } = makeMonitor(t, {});
  const id = mon.slots[0].id;
  assert.equal(mon.updateSlotSettings(id, { autocompact: { enabled: true, window: 'auto', idle: '100k' } }).changed, true);
  assert.match(events.read({ limit: 1 })[0].text, /쉴 때 압축 10만부터/);
  mon.updateSlotSettings(id, { autocompact: { enabled: true, window: '500k' } }); // PC 표의 고르기 칸 (idle 안 보냄)
  assert.equal(mon.slots.find((s) => s.id === id).autocompact.idle, '100k', '그대로');
  const r = mon.updateAllSettings({ idle: 'off', apply: 'idle' });
  assert.equal(r.ok, true);
  assert.ok(mon.slots.every((s) => s.autocompact.idle === 'off'));
  assert.equal(mon.slots.find((s) => s.id === id).autocompact.window, '500k', '기준은 세션마다 그대로');
  assert.match(events.read({ limit: 1 })[0].text, /쉴 때 압축 끔/);
  assert.equal(mon.updateAllSettings({ idle: '1m' }).status, 400);
});
