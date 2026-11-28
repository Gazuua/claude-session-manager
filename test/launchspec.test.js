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
