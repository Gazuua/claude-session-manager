'use strict';
/* 모드 (SPEC 7): 수동 전환 · probe · 자동 전환 스위치 · 목표가 바뀐 슬롯에 이유 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildConfig } = require('../src/config.js');
const { ModeEngine } = require('../src/engine/mode.js');
const { initialState } = require('../src/engine/state.js');
const { judge, probeArgs, probeFable } = require('../src/claude/probe.js');
const { OK_AFTER_MS } = require('../src/lib/limits.js');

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
  assert.equal(m.state.slots.a.applyBy, 'user', '손으로 고른 모델은 사용자가 누른 것 — 재시작 횟수 제한에서 뺀다');
  me.setMode('fable', 'auto-reset');
  assert.equal(m.state.slots.a.applyBy, undefined, '자동 전환은 센다');
  me.setMode('opus', 'manual-opus');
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

/* ───── 모델을 하나로 고른다 (사용자 요청 2026-11-28 · 그전에는 Fable ↔ Opus 만) ───── */

test('수동 전환: 아무 모델로나 (Sonnet) · 복귀 예정은 다음 초기화 · 모르는 모델은 거절', async () => {
  const { m, me, events } = rig();
  const r = await me.manual('sonnet');
  assert.deepEqual([r.ok, r.changed, m.state.mode, m.state.modeReason], [true, true, 'sonnet', 'manual-sonnet']);
  assert.equal(m.state.fableBlockedUntil, Date.parse('2026-11-14T13:00:00+09:00'));
  assert.equal(m.state.slots.a.pendingReason, '모델 전환(Fable → Sonnet)');
  assert.equal(m.state.slots.f, undefined, 'Fable 고정 슬롯은 그대로');
  assert.equal(m.state.slots.s, undefined, 'Sonnet 고정 슬롯은 그대로 (이미 Sonnet)');
  const ev = events.find((e) => e.action === '전환 · Fable → Sonnet');
  assert.match(ev.text, /^수동 · 복귀 2026-11-14 \(토\) 13:00$/);
  assert.deepEqual((await me.manual('sonnet')).changed, false, '같은 모델이면 아무 일도 없다');
  for (const bad of ['auto', 'haiku', 'gpt', undefined]) assert.deepEqual(await me.manual(bad), { ok: false, error: 'target' });
});

test('수동 전환: 알던 복귀 예정 시각이 이미 지났으면 로그에 적지 않는다', async () => {
  const { m, me, events } = rig();
  await me.manual('opus');
  m.state.fableBlockedUntil = m.now() - 1000;
  await me.manual('sonnet');
  assert.equal(events.find((e) => e.action === '전환 · Opus → Sonnet').text, '수동');
});

test('수동 전환: Opus ↔ Sonnet 사이로 옮기면 알던 복귀 예정 시각은 그대로 · Fable 복귀는 어느 모델에서든 같은 길 (probe)', async () => {
  const { m, me, probes } = rig('available');
  await me.manual('opus');
  const until = Date.parse('2026-11-13T09:00:00+09:00');
  m.state.fableBlockedUntil = until; // 한도 오류가 알려 준 시각
  await me.manual('sonnet');
  assert.equal(m.state.mode, 'sonnet');
  assert.equal(m.state.fableBlockedUntil, until);
  assert.equal(m.state.slots.a.pendingReason, '모델 전환(Opus → Sonnet)');
  const r = await me.manual('fable');
  assert.deepEqual([r.ok, r.probe, m.state.mode, m.state.fableBlockedUntil], [true, 'available', 'fable', null]);
  assert.equal(probes(), 1);
  assert.equal(m.state.slots.a.pendingReason, '모델 전환(Sonnet → Fable)');
});

test('한도 때 모델: opus · sonnet 만 · 바꾸면 기록 · 다음 한도 전환부터 (지금 모드는 그대로)', () => {
  const { m, me, events } = rig();
  assert.equal(me.view().fallback, 'opus');
  assert.deepEqual(me.setFallback('sonnet'), { ok: true, changed: true });
  assert.equal(m.state.fallbackModel, 'sonnet');
  assert.equal(m.state.mode, 'fable');
  assert.deepEqual(me.setFallback('sonnet'), { ok: true, changed: false });
  assert.deepEqual(events.filter((e) => e.action === '한도 때 모델').map((e) => e.text), ['Sonnet']);
  for (const bad of ['fable', 'auto', 'haiku', '', null]) assert.deepEqual(me.setFallback(bad), { ok: false, status: 400, error: 'fallbackModel' });
  // 한도 오류 → 정해 둔 모델로
  me.onFableLimit('a', { t: m.now() + 1000, resetsAt: 1794628800 });
  assert.equal(m.state.mode, 'sonnet');
  assert.equal(m.state.modeReason, 'auto-limit');
});

test('화면에 줄 모드: 고를 수 있는 모델 · 한도 때 모델 · 한도를 봤는지(limited) · 복귀 시각 지남은 한도 때문일 때만', async () => {
  const { m, me } = rig();
  const t = m.now();
  assert.deepEqual(me.view(), {
    mode: 'fable', models: ['fable', 'opus', 'sonnet'], fallback: 'opus', fallbacks: ['opus', 'sonnet'], autoSwitch: true, since: t, reason: 'init',
    fableBlockedUntil: null, okAt: null, fableOkAt: null, blocked: false, limited: false, returnDue: false, lastLimit: null, lastProbe: null, nextProbeAt: null, probing: false,
  });
  // 손으로 고름 (한도 없음): 막힘 표시는 있지만(복귀 예정) 한도를 본 것은 아니다
  await me.manual('sonnet');
  let v = me.view(t);
  assert.deepEqual([v.mode, v.blocked, v.limited, v.returnDue], ['sonnet', true, false, false]);
  const later = m.state.fableBlockedUntil + 3600e3;
  assert.equal(me.view(later).returnDue, false, '손으로 고른 것뿐이면 복귀 예정 시각이 지나도 알리지 않는다');
  // 한도를 봤다
  m.state.lastLimitEvent = { slot: 'a', t: t + 1 };
  v = me.view(t + 2);
  assert.deepEqual([v.blocked, v.limited, v.returnDue], [true, true, false]);
  assert.equal(me.view(later).returnDue, true);
  // 한도 뒤 5분 안의 Fable 응답은 한도 전에 보낸 요청이 늦게 끝난 것일 수 있다 — 아직 막힘
  m.state.lastFableOkAt = t + 5;
  assert.deepEqual([me.view(t + 6).limited, me.view(later).returnDue], [true, true]);
  // 5분 넘어 Fable 로 응답을 받았으면 한도는 지난 일
  m.state.lastFableOkAt = t + 1 + OK_AFTER_MS + 1;
  assert.deepEqual([me.view(t + 6).limited, me.view(later).returnDue], [false, false]);
});
