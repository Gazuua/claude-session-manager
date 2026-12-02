'use strict';
/* 기록 형식 점검 · API 장애 묶기 · Claude Code 바뀜 (SPEC 14.12 · 사용자 승인 2026-11-28) */
const test = require('node:test');
const assert = require('node:assert/strict');
const { formatCheck } = require('../src/claude/transcript-lines.js');
const { OutageWatch } = require('../src/engine/outage.js');
const { makeMonitor } = require('./kit.js');

const actions = (ev) =>
  ev
    .read({ limit: 50 })
    .reverse()
    .map((e) => [e.action, e.slot || null, e.text || null]);

test('형식 점검: 응답 줄은 모델 · usage 를 읽었나 · 압축 · 오류 줄은 아는 값인가 · 버전 없는 줄 · 부속 에이전트 · 가짜 응답은 안 본다', () => {
  const a = (msg, extra = {}) => formatCheck({ type: 'assistant', version: '2.1.332', message: msg, ...extra });
  assert.deepEqual(a({ model: 'claude-fable-5-2', usage: { input_tokens: 3 } }), { ver: '2.1.332', what: 'a', ok: true });
  assert.deepEqual(a({ model: 'claude-fable-5-2', tokens: { in: 3 } }), { ver: '2.1.332', what: 'a', ok: false }, 'usage 가 옮겨 감');
  assert.equal(a({ model: '<synthetic>' }), null);
  assert.equal(a({ model: 'x', usage: { input_tokens: 1 } }, { isSidechain: true }), null);
  assert.equal(formatCheck({ type: 'assistant', message: { model: 'x', usage: { input_tokens: 1 } } }), null, '버전 없음');
  assert.deepEqual(a({}, { isApiErrorMessage: true, error: 'overloaded' }), { ver: '2.1.332', what: 'err', ok: true });
  assert.deepEqual(a({}, { isApiErrorMessage: true, error: 'brand_new<b>' }), { ver: '2.1.332', what: 'err', ok: false, odd: 'brand_newb' });
  const c = (m) => formatCheck({ type: 'system', subtype: 'compact_boundary', version: '2.1.333', compactMetadata: m });
  assert.deepEqual(c({ trigger: 'auto', preTokens: 5 }), { ver: '2.1.333', what: 'compact', ok: true });
  assert.deepEqual(c({ trigger: 'sleepy', preTokens: 5 }), { ver: '2.1.333', what: 'compact', ok: false, odd: 'sleepy' });
  assert.deepEqual(c({ trigger: 'auto', tokensBefore: 5 }), { ver: '2.1.333', what: 'compact', ok: false });
});

test('형식 점검 경고: 응답 줄을 못 읽음(10줄 다 · 20줄 중 절반 넘게) · 모르는 종류 — 버전마다 한 번', (t) => {
  const { mon, events } = makeMonitor(t, {});
  const tr = (fmt) => ({ fmt: new Map(Object.entries(fmt)) });
  mon.records.checkFormat({ id: 'a' }, tr({ '2.1.332': { a: 500, aOk: 500, odd: new Map() }, '2.1.333': { a: 9, aOk: 0, odd: new Map() } }));
  assert.deepEqual(actions(events), [], '잘 읽음 · 아직 9줄');
  mon.records.checkFormat({ id: 'a' }, tr({ '2.1.333': { a: 10, aOk: 0, odd: new Map([['compact:sleepy', 2]]) } }));
  mon.records.checkFormat({ id: 'b' }, tr({ '2.1.333': { a: 30, aOk: 0, odd: new Map([['compact:sleepy', 1]]) }, '2.1.334': { a: 40, aOk: 15, odd: new Map() } }));
  assert.deepEqual(actions(events), [
    ['기록 형식', 'a', 'Claude Code 2.1.333 · 응답 줄 못 읽음'],
    ['기록 형식', 'a', 'Claude Code 2.1.333 · 모르는 압축 종류 sleepy'],
    ['기록 형식', 'b', 'Claude Code 2.1.334 · 응답 줄 못 읽음'],
  ]);
  assert.equal(events.read({ limit: 1 })[0].level, 'warn', '경고 → 폰 · 트레이 알림');
});

test('기록의 새 줄로: 응답 줄 형식이 바뀌면 경고 (실제 기록 파일 · 따라 읽기)', async (t) => {
  const { L, writeJsonl, appendJsonl } = require('./helpers.js');
  const w = makeMonitor(t, {});
  const tr = new (require('../src/claude/transcripts.js').TranscriptTracker)(require('node:path').join(w.cfg.dataDir, 'x.jsonl'));
  writeJsonl(tr.file, [L.assistant(0, 'claude-fable-5-2')]);
  tr.update();
  const odd = (i) => ({ type: 'assistant', version: '2.1.340', timestamp: new Date(Date.UTC(2026, 10, 28, 3, i)).toISOString(), message: { model: 'claude-fable-5-2', tokens: { in: 1 } } });
  appendJsonl(tr.file, Array.from({ length: 12 }, (_, i) => odd(i)));
  tr.update();
  w.mon.records.checkFormat({ id: 'a' }, tr);
  assert.deepEqual(actions(w.events).at(-1), ['기록 형식', 'a', 'Claude Code 2.1.340 · 응답 줄 못 읽음']);
});

test('기록의 새 줄로: 표지 글자가 안 맞게 바뀌어(빈칸) 줄을 하나도 못 알아보면 경고 — 2000줄 넘게 표지 없음 (2026-12-02 리뷰)', async (t) => {
  const { L, writeJsonl, appendJsonl } = require('./helpers.js');
  const w = makeMonitor(t, {});
  const tr = new (require('../src/claude/transcripts.js').TranscriptTracker)(require('node:path').join(w.cfg.dataDir, 'x.jsonl'));
  writeJsonl(tr.file, [L.assistant(0, 'claude-fable-5-2')]);
  tr.update();
  const spaced = (i) => JSON.stringify({ type: 'assistant', version: '2.1.341', timestamp: new Date(Date.UTC(2026, 10, 28, 3, 0, i)).toISOString(), message: { model: 'claude-fable-5-2', usage: { input_tokens: 1 } } }).replace(/":/g, '": ');
  appendJsonl(tr.file, Array.from({ length: 1999 }, (_, i) => spaced(i)));
  tr.update();
  w.mon.records.checkFormat({ id: 'a' }, tr);
  assert.equal(tr.parseFails, 0, '파싱조차 안 한 줄이라 깨진 줄로도 안 셌다');
  assert.deepEqual(actions(w.events), [], '1999줄은 아직');
  appendJsonl(tr.file, [spaced(1999)]);
  tr.update();
  w.mon.records.checkFormat({ id: 'a' }, tr);
  assert.deepEqual(actions(w.events).at(-1), ['기록 형식', 'a', 'Claude Code 2.1.341 · 응답 줄 못 읽음']);
  // 데몬이 처음 읽을 때(끝에서 거꾸로)도 끝쪽의 표지 없는 줄을 센다
  const first = new (require('../src/claude/transcripts.js').TranscriptTracker)(tr.file);
  first.update();
  assert.equal(first.fmt.get('2.1.341').aOk, 0);
  assert.ok(first.fmt.get('2.1.341').a >= 2000);
  // 표지 줄이 사이에 있으면 다시 센다 (보통 기록)
  const ok = new (require('../src/claude/transcripts.js').TranscriptTracker)(require('node:path').join(w.cfg.dataDir, 'y.jsonl'));
  writeJsonl(ok.file, [L.assistant(0, 'claude-fable-5-2')]);
  ok.update();
  appendJsonl(ok.file, [...Array.from({ length: 1500 }, () => L.owner()), L.turn(1000), ...Array.from({ length: 1500 }, () => ({ type: 'user', version: '2.1.341' }))]);
  ok.update();
  assert.equal(ok.fmt.size, 0);
});

test('기록의 새 줄로: 워크플로를 기다리는 동안 붙는 메타 줄(version 없음)은 2000줄 넘어도 안 센다 — 거짓 「응답 줄 못 읽음」 없음 (2026-12-02 리뷰)', async (t) => {
  const path = require('node:path');
  const { L, writeJsonl, appendJsonl } = require('./helpers.js');
  const { TranscriptTracker } = require('../src/claude/transcripts.js');
  const w = makeMonitor(t, {});
  const V = '2.1.334';
  let ts = Date.UTC(2026, 11, 2, 6, 0, 0);
  const user = () => ({ ...L.user((ts += 1000), 'C:\\x', 's'), version: V });
  const asst = () => ({ ...L.assistant((ts += 1000), 'claude-fable-5-2'), version: V });
  // 이 PC 기록에서 본 모양 (type 만 · 30분에 1,500줄쯤)
  const meta = () => [{ type: 'data-flow-records', v: 1, sessionId: 's', records: [] }, L.owner(), L.lastPrompt(), { type: 'atis-latch', sessionId: 's' }];
  const file = path.join(w.cfg.dataDir, 'wait.jsonl');
  writeJsonl(file, [user(), asst()]);
  const tr = new TranscriptTracker(file);
  tr.update();
  appendJsonl(file, Array.from({ length: 30 }, () => [user(), asst()]).flat());
  tr.update();
  appendJsonl(file, Array.from({ length: 600 }, meta).flat()); // 2,400줄
  tr.update();
  const first = new TranscriptTracker(file); // 데몬을 다시 띄워 처음 읽을 때 (끝쪽이 메타 줄)
  first.update();
  appendJsonl(file, [user(), asst()]); // 워크플로가 끝나 결과 → 응답
  tr.update();
  first.update();
  for (const x of [tr, first]) w.mon.records.checkFormat({ id: 'a' }, x);
  assert.deepEqual(actions(w.events), []);
  assert.equal(tr.fmt.get(V).a, tr.fmt.get(V).aOk, '응답 줄은 모두 읽음');

  // 표지가 통째로 안 맞는 대화 줄은 메타 줄이 사이에 끼어도 이어서 센다 (메타 줄은 세지도 끊지도 않는다)
  const spaced = () => JSON.stringify({ ...asst(), version: '2.1.341' }).replace(/":/g, '": ');
  const odd = new TranscriptTracker(path.join(w.cfg.dataDir, 'odd.jsonl'));
  writeJsonl(odd.file, [L.assistant(0, 'claude-fable-5-2')]);
  odd.update();
  appendJsonl(odd.file, [...Array.from({ length: 1000 }, spaced), ...Array.from({ length: 750 }, meta).flat(), ...Array.from({ length: 1000 }, spaced)]);
  odd.update();
  w.mon.records.checkFormat({ id: 'b' }, odd);
  assert.deepEqual(actions(w.events).at(-1), ['기록 형식', 'b', 'Claude Code 2.1.341 · 응답 줄 못 읽음']);
});

function outage() {
  const evs = [];
  let now = 1_000_000;
  const m = { now: () => now, events: { append: (e) => evs.push([e.action, e.slot || null, e.text, e.level || 'info']) } };
  return { w: new OutageWatch(m), evs, at: (t) => (now = t), m };
}

test('API 장애: 세션 하나의 오류는 그 세션 것 · 10분 안에 둘째 세션 → 「API 장애 같음」 하나 · 그 뒤는 묶음에 · 조용해지면 끝', () => {
  const { w, evs, at } = outage();
  assert.equal(w.onError('a', { error: 'rate_limit' }), false, '한도는 묶지 않는다 (records.js 가 따로)');
  assert.equal(w.onError('a', { error: 'overloaded' }), true);
  assert.deepEqual(evs, [['API 오류', 'a', '과부하', 'warn']]);
  at(1_000_000 + 4 * 60_000);
  assert.equal(w.note('b', 'stall'), true, '둘째 세션 → 장애');
  at(1_000_000 + 5 * 60_000);
  w.onError('c', { error: 'server_error' });
  assert.deepEqual(evs.slice(1), [['API 장애 같음', null, '세션 2개 · 과부하 · 응답 없음', 'warn']], '셋째는 묶음에 (따로 알리지 않음)');
  assert.deepEqual(w.view(), { since: 1_000_000, slots: 3, why: ['과부하', '응답 없음', '서버 오류'] });
  const views = [{ id: 'b', stall: { kind: 'reply' } }];
  at(1_000_000 + 30 * 60_000);
  w.tick(views, 1_000_000 + 30 * 60_000);
  assert.ok(w.view(), '아직 멈춘 세션이 있으면 안 끝남');
  w.tick([{ id: 'b', stall: null }], 1_000_000 + 30 * 60_000);
  assert.equal(w.view(), null);
  assert.deepEqual(evs.at(-1), ['API 장애 끝', null, '5분 · 세션 3개', 'info']);
});

test('API 장애: 10분 넘게 떨어진 두 세션은 따로 · 멈춘 세션 경고는 둘째부터 묶음', (t) => {
  const { w, evs, at } = outage();
  w.onError('a', { error: 'overloaded' });
  at(1_000_000 + 11 * 60_000);
  w.onError('b', { error: 'overloaded' });
  assert.deepEqual(evs.map((e) => e[0]), ['API 오류', 'API 오류']);
  // 멈춘 세션 (stall.js): 첫째는 그 세션 경고 · 둘째는 장애 하나로
  const { mon, events } = makeMonitor(t, {});
  mon.outage.note('x', 'stall');
  assert.equal(mon.outage.note('y', 'stall'), true);
  assert.deepEqual(actions(events).map((e) => e[0]), ['API 장애 같음']);
});

test('Claude Code 바뀜: 설치 버전이 저절로 바뀌면 로그 (자동 업데이트 · 우리가 설치한 것은 「업데이트」로 따로)', async (t) => {
  let inst = '2.1.332';
  const updater = { updateChannel: () => 'latest', fetchLatest: async () => '2.1.333', installedVersion: async () => inst, runUpdate: async () => ({ ok: true }) };
  const { mon, events } = makeMonitor(t, { updater });
  await mon.updates.check();
  inst = '2.1.333';
  await mon.updates.check();
  await mon.updates.check();
  assert.deepEqual(
    actions(events).filter((e) => e[0] === 'Claude Code 바뀜'),
    [['Claude Code 바뀜', null, '2.1.332 → 2.1.333']],
  );
});
