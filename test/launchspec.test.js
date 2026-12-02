'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildConfig } = require('../src/config.js');
const { computeSpec, sameSpec, buildArgs, resumePrompt, targetModelKey } = require('../src/claude/launchspec.js');

const cfg = buildConfig({});
const slot = (o = {}) => ({ id: 's', title: 's', dir: 's', order: 1, protected: false, model: 'auto', effort: 'auto', autocompact: { enabled: true, window: 'auto' }, ...o });

test('모델 정책 × 모드 (SPEC 6.1)', () => {
  assert.equal(targetModelKey(slot(), 'fable'), 'fable');
  assert.equal(targetModelKey(slot(), 'opus'), 'opus');
  assert.equal(targetModelKey(slot(), 'sonnet'), 'sonnet', '모드는 아무 모델이나 (2026-11-28 · 그전에는 fable · opus 뿐)');
  assert.equal(targetModelKey(slot(), 'gpt'), 'fable', '모르는 모드는 평소 모델');
  assert.equal(targetModelKey(slot(), undefined), 'fable');
  assert.equal(computeSpec(slot(), 'sonnet', cfg).model, cfg.models.sonnet);
  for (const m of ['fable', 'opus', 'sonnet']) {
    assert.equal(targetModelKey(slot({ model: m }), 'fable'), m, '고정 슬롯은 모드와 상관없음');
    assert.equal(targetModelKey(slot({ model: m }), 'opus'), m);
  }
});

test('effort: 자동 = effortDefaults (opus max · 나머지 넘기지 않음) · 고정 = 그 값 (SPEC 6.2)', () => {
  assert.equal(computeSpec(slot(), 'opus', cfg).effort, 'max');
  assert.equal(computeSpec(slot(), 'fable', cfg).effort, null);
  assert.equal(computeSpec(slot({ model: 'sonnet' }), 'opus', cfg).effort, null);
  assert.equal(computeSpec(slot({ effort: 'high' }), 'fable', cfg).effort, 'high');
});

test('옵션: 세션 지정 · 모델 별칭 · effort · 자동 압축 · 첫 입력 (SPEC 6.4)', () => {
  const spec = computeSpec(slot(), 'opus', cfg);
  assert.deepEqual(buildArgs(spec, { resumeId: 'abc' }, '이어서', cfg), ['--resume', 'abc', '--model', 'opus', '--effort', 'max', '이어서']);
  assert.deepEqual(buildArgs(computeSpec(slot(), 'fable', cfg), { continueLast: true }, null, cfg), ['--continue', '--model', 'fable']);
  assert.deepEqual(buildArgs(computeSpec(slot({ model: 'sonnet' }), 'opus', cfg), { newId: 'n1' }, null, cfg), ['--session-id', 'n1', '--model', 'sonnet']);
  const off = computeSpec(slot({ autocompact: { enabled: false, window: 'auto' } }), 'fable', cfg);
  assert.deepEqual(buildArgs(off, { resumeId: 'x' }, null, cfg).slice(-2), ['--settings', '{"autoCompactEnabled":false}']);
  const w = computeSpec(slot({ autocompact: { enabled: true, window: '500k' } }), 'fable', cfg);
  assert.deepEqual(buildArgs(w, { resumeId: 'x' }, null, cfg).slice(-2), ['--autocompact', '500k']);
  const dev = buildConfig({ extraClaudeArgs: ['--permission-mode', 'plan'], allowLocalUi: true });
  assert.deepEqual(buildArgs(computeSpec(slot(), 'fable', dev), { resumeId: 'x' }, '/compact', dev).slice(-3), ['--permission-mode', 'plan', '/compact']);
});

test('같은 실행 사양인지: 모델 · effort · 자동 압축만 본다', () => {
  const a = computeSpec(slot(), 'opus', cfg);
  assert.equal(sameSpec(a, computeSpec(slot(), 'opus', cfg)), true);
  assert.equal(sameSpec(a, computeSpec(slot(), 'fable', cfg)), false);
  assert.equal(sameSpec(a, computeSpec(slot({ effort: 'high' }), 'opus', cfg)), false);
  assert.equal(sameSpec(a, computeSpec(slot({ autocompact: { enabled: false, window: 'auto' } }), 'opus', cfg)), false);
  assert.equal(sameSpec(a, null), false);
});

test('이어서 진행 문구에 이유를 넣는다 (SPEC 9)', () => {
  const s = resumePrompt(cfg, '모델 전환(Fable → Opus)');
  assert.ok(s.startsWith('세션 매니저가 모델 전환(Fable → Opus) 때문에'));
  assert.ok(!s.includes('{reason}'));
});

test('Ultracode (SPEC 6.7 · FINDINGS 10.67): 그 세션에만 --settings 로 ultracode + 동적 워크플로 · 다른 설정과 한 JSON · 옛 사양은 꺼짐으로 본다', () => {
  const { launchText } = require('../src/claude/launchspec.js');
  const on = computeSpec(slot({ ultracode: true }), 'opus', cfg);
  assert.equal(on.ultracode, true);
  assert.equal(computeSpec(slot(), 'opus', cfg).ultracode, false, '칸이 없는 슬롯 = 꺼짐');
  assert.deepEqual(buildArgs(on, { resumeId: 'x' }, null, cfg).slice(-2), ['--settings', '{"ultracode":true,"enableWorkflows":true}']);
  // 쉴 때 압축 끔 · 자동 압축 끔과 겹치면 --settings 하나로 (둘을 주면 하나만 먹을 수 있다)
  const both = buildArgs(computeSpec(slot({ ultracode: true, autocompact: { enabled: true, window: '500k', idle: 'off' } }), 'opus', cfg), { resumeId: 'x' }, null, cfg);
  assert.equal(both.filter((x) => x === '--settings').length, 1);
  assert.deepEqual(both.slice(-4), ['--settings', '{"idleCompaction":false,"ultracode":true,"enableWorkflows":true}', '--autocompact', '500k']);
  const offAc = buildArgs(computeSpec(slot({ ultracode: true, autocompact: { enabled: false, window: 'auto' } }), 'fable', cfg), { resumeId: 'x' }, null, cfg);
  assert.deepEqual(offAc.slice(-2), ['--settings', '{"autoCompactEnabled":false,"ultracode":true,"enableWorkflows":true}']);
  // 적용 대기: 켜고 끄면 다시 띄울 일 · 이 칸 전에 띄운 세션의 사양(칸 없음)은 꺼짐과 같다 — 데몬을 새로 띄워도 세션이 다시 뜨지 않는다
  const before = computeSpec(slot(), 'opus', cfg);
  delete before.ultracode;
  assert.equal(sameSpec(computeSpec(slot(), 'opus', cfg), before), true);
  assert.equal(sameSpec(on, before), false);
  assert.equal(sameSpec(on, computeSpec(slot({ ultracode: true }), 'opus', cfg)), true);
  assert.equal(launchText(on, 'resume'), 'Opus · max · Ultracode · 이어서 진행');
});

test('Ultracode 설정: 하나 · 전체 — 바꾸면 적용 대기 · 로그 · 다른 칸은 그대로 · 슬롯 파일에 남는다 (SPEC 6.7)', async (t) => {
  const { makeMonitor } = require('./kit.js');
  const { validateSlot } = require('../src/slots.js');
  const { mon, events } = makeMonitor(t, {});
  const [a, b] = mon.slots.map((s) => s.id);
  assert.equal(mon.updateSlotSettings(a, { ultracode: true }).changed, true);
  assert.match(events.read({ limit: 1 })[0].text, /^Ultracode 켬 · 쉴 때$/);
  assert.equal(mon.state.slots[a].pendingReason, '설정 변경(Ultracode 켬)');
  const s = mon.slots.find((x) => x.id === a);
  assert.equal(s.ultracode, true);
  assert.equal(s.effort, 'auto', '다른 칸은 그대로');
  assert.deepEqual(validateSlot(s, mon.cfg), []);
  assert.deepEqual(validateSlot({ ...s, ultracode: 'yes' }, mon.cfg), ['ultracode']);
  assert.equal(mon.updateSlotSettings(a, { effort: 'max' }).changed, true);
  assert.equal(mon.slots.find((x) => x.id === a).ultracode, true, '안 보낸 Ultracode 는 그대로');
  assert.equal(mon.updateSlotSettings(a, { ultracode: true }).changed, false);
  // 전체: 다른 세션만 바뀐다 · 로그 한 줄
  const r = await mon.updateAllSettings({ ultracode: true, apply: 'idle' });
  assert.deepEqual(r, { ok: true, changed: [b, ...mon.slots.slice(2).map((x) => x.id)] });
  assert.match(events.read({ limit: 1 })[0].text, /^Ultracode 켬 · 세션 \d+개 · 쉴 때$/);
  assert.equal((await mon.updateAllSettings({ ultracode: 'on' })).status, 400);
  await mon.updateAllSettings({ ultracode: false });
  assert.ok(mon.slots.every((x) => x.ultracode === false));
});
