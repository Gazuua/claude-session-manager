'use strict';
/* 모드 (SPEC 7): 수동 전환 · probe · 자동 전환 스위치 · 목표가 바뀐 슬롯에 이유 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildConfig } = require('../src/config.js');
const { ModeEngine } = require('../src/engine/mode.js');
const { initialState } = require('../src/engine/state.js');
const { judge, probeArgs, probeFable } = require('../src/claude/probe.js');

const slot = (id, model) => ({ id, title: id, dir: id, order: 1, protected: false, model, effort: 'auto', autocompact: { enabled: true, window: 'auto' } });

function rig(probeResult = 'blocked') {
  const cfg = buildConfig({});
  const t = Date.parse('2026-11-12T00:00:00Z');
  const events = [];
  const m = { cfg, state: initialState(t), slots: [slot('a', 'auto'), slot('f', 'fable'), slot('s', 'sonnet')], events: { append: (e) => events.push(e) }, save() {}, now: () => t };
  let probes = 0;
  const me = new ModeEngine({
    monitor: m,
    probe: async () => {
      probes++;
      return { result: probeResult, detail: probeResult, ms: 400, at: t };
    },
  });
  return { m, me, events, probes: () => probes };
}

test('Opus 전환 (수동): 자동 슬롯만 적용 대기 이유 · 복귀 예정은 다음 토요일 13:00', async () => {
  const { m, me, events } = rig();
  const r = await me.manual('opus');
  assert.equal(r.ok, true);
  assert.equal(m.state.mode, 'opus');
  assert.equal(m.state.modeReason, 'manual-opus');
  assert.equal(m.state.fableBlockedUntil, Date.parse('2026-11-14T13:00:00+09:00'));
  assert.equal(m.state.slots.a.pendingReason, '모델 전환(Fable → Opus)');
  assert.equal(m.state.slots.a.applyWhen, 'idle');
  assert.equal(m.state.slots.f, undefined, 'Fable 고정 슬롯은 그대로');
  assert.equal(m.state.slots.s, undefined, 'Sonnet 고정 슬롯은 그대로');
  assert.ok(events.some((e) => e.action === '전환 · Fable → Opus'));
});

test('Fable 복귀 (수동): probe 가 막혔으면 모드 그대로 · 그래도 복귀(force)면 바꾼다', async () => {
  const { m, me, probes } = rig('blocked');
  m.state.mode = 'opus';
  const r = await me.manual('fable');
  assert.deepEqual([r.ok, r.probe, m.state.mode], [false, 'blocked', 'opus']);
  assert.equal(probes(), 1);
  const f = await me.manual('fable', { force: true });
  assert.deepEqual([f.ok, m.state.mode, m.state.modeReason], [true, 'fable', 'manual-fable']);
  assert.equal(probes(), 1, '강제 복귀는 probe 를 다시 하지 않는다');
  assert.equal(m.state.slots.a.pendingReason, '모델 전환(Opus → Fable)');
});

test('Fable 복귀: probe 가 풀렸으면 바꾸고 lastFableOkAt 을 남긴다', async () => {
  const { m, me } = rig('available');
  m.state.mode = 'opus';
  const r = await me.manual('fable');
  assert.equal(r.ok, true);
  assert.equal(m.state.mode, 'fable');
  assert.ok(m.state.lastFableOkAt);
  assert.equal(m.state.lastProbe.result, 'available');
});

test('자동 전환 켜기/끄기는 기록을 남긴다', () => {
  const { m, me, events } = rig();
  assert.equal(me.setAutoSwitch(false), true);
  assert.equal(m.state.autoSwitch, false);
  assert.equal(me.setAutoSwitch(false), false);
  assert.ok(events.some((e) => e.action === '자동 전환 끔'));
});

test('probe 명령 · 판정 (SPEC 13 · FINDINGS 6)', async () => {
  const cfg = buildConfig({});
  const a = probeArgs(cfg);
  assert.ok(a.includes('--no-session-persistence'));
  assert.deepEqual(a.slice(0, 3), ['-p', '--model', 'fable']);
  assert.equal(judge('{"type":"result","is_error":false,"result":"OK"}').result, 'available');
  assert.equal(judge('{"type":"result","subtype":"success","is_error":true,"api_error_status":429,"api_error":"model_requires_usage_credits"}').result, 'blocked');
  // 2.1.332 (2026-11-26 실제 · FINDINGS 10.35): usage_limit_reached + "You've hit your Fable limit"
  assert.deepEqual(judge('{"type":"result","subtype":"success","is_error":true,"api_error_status":429,"api_error":"usage_limit_reached","result":"You\'ve hit your Fable limit · resets Nov 28, 1pm (Asia/Seoul)"}'), { result: 'blocked', detail: 'usage_limit_reached' });
  assert.deepEqual(judge('{"type":"result","is_error":true,"api_error":"something_new","result":"You\'ve hit your Fable limit"}'), { result: 'blocked', detail: 'text' }, '오류 이름이 또 바뀌어도 문구로');
  assert.equal(judge('{"is_error":true,"api_error":"overloaded"}').result, 'unknown');
  assert.equal(judge('not json').result, 'unknown');
  const dry = await probeFable(buildConfig({ dryRun: true }), { run: async () => assert.fail('dry-run 은 실행하지 않는다') });
  assert.deepEqual([dry.result, dry.detail], ['unknown', 'dry-run']);
  let ran = null;
  const live = await probeFable(buildConfig({ dryRun: false, dataDir: require('node:os').tmpdir() + '\\csm-probe-test' }), {
    run: async (c, args, cwd) => {
      ran = { args, cwd };
      return { err: null, stdout: '{"is_error":false}' };
    },
  });
  assert.equal(live.result, 'available');
  assert.ok(ran.cwd.endsWith('probe'), 'data/probe 에서 실행');
});
