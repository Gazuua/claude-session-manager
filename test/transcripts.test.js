'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { classify, reduce, emptySummary, currentOf } = require('../src/claude/transcript-lines.js');
const { TranscriptTracker } = require('../src/claude/transcripts.js');
const { findTranscript, hasConversation } = require('../src/claude/projects.js');
const { L, tmp, uuid, writeJsonl, appendJsonl, fakeHome, transcriptPath } = require('./helpers.js');

const T0 = Date.parse('2026-11-11T02:00:00Z');
const min = (n) => T0 + n * 60000;

test('classify: 응답 줄 → 모델 · effort · 문맥 (input + cache_creation + cache_read)', () => {
  const r = classify(L.assistant(min(0), 'claude-opus-5-5', { cc: 3000, cr: 179000 }));
  assert.deepEqual(r, { k: 'a', t: min(0), model: 'claude-opus-5-5', effort: 'max', ctx: 182002, tool: false, ttl: null });
  assert.equal(classify(L.assistant(min(0), 'claude-haiku-5-5', { sidechain: true })), null, '부속 에이전트 줄은 뺀다');
  assert.equal(classify({ type: 'assistant', timestamp: 'x', message: { model: 'claude-opus-5-5' } }), null, '시각이 없으면 뺀다');
});

test('classify: Fable 한도 (문구) · Fable 한도 (apiError) · 일반 한도', () => {
  const a = classify(L.fableLimit(min(1)));
  assert.equal(a.k, 'limit');
  assert.equal(a.fable, true);
  assert.equal(a.rule, 'text');
  assert.equal(a.resetsAt, 1794628800000);
  assert.equal(a.rateLimitType, 'seven_day_overage_included');
  const b = classify(L.fableLimit(min(1), 1794628800, { text: false }));
  assert.equal(b.fable, null, 'apiError 만 맞으면 그때 모델이 Fable 인지 보고 정한다');
  assert.equal(b.rule, 'apiError');
  const c = classify(L.generalLimit(min(1)));
  assert.equal(c.fable, false);
  assert.equal(c.rule, 'rate_limit');
});

test('classify: 2.1.332 의 Fable 한도 (문구 hit · usage_limit_reached) · 문구가 또 바뀌어도 rateLimitType 으로 — 그때 모델이 Fable 일 때만 (FINDINGS 10.35)', () => {
  const a = classify(L.fableLimitHit(min(1)));
  assert.deepEqual([a.k, a.fable, a.rule, a.apiError, a.error, a.rateLimitType, a.resetsAt], ['limit', true, 'text', 'usage_limit_reached', 'rate_limit', 'seven_day_overage_included', 1795842000000]);
  assert.equal(classify(L.fableLimit(min(1))).rule, 'text', '옛 문구(reached)도 그대로');
  const other = () => classify(L.fableLimitHit(min(1), 1795842000, { text: 'Weekly limit reached for this model' }));
  assert.deepEqual([other().fable, other().rule], [null, 'rateLimitType']);
  const s1 = emptySummary();
  reduce(s1, classify(L.assistant(min(0), 'claude-fable-5-2')));
  assert.equal(reduce(s1, other()).fable, true);
  const s2 = emptySummary();
  reduce(s2, classify(L.assistant(min(0), 'claude-opus-5-5')));
  assert.equal(reduce(s2, other()).fable, false, 'Opus 로 돌던 세션이면 Fable 한도가 아니다');
  const g = classify(L.generalLimit(min(1)));
  assert.deepEqual([g.fable, g.rule], [false, 'rate_limit'], "「You've hit your limit」(five_hour) 은 그대로 일반 한도");
});

test('classify: /compact 실패 — Fable 한도면 Fable 이 막힌 흔적 (멈춤은 아니다) · 다른 이유 · 성공한 /compact 줄은 무시', () => {
  assert.deepEqual(classify(L.compactFail(min(2))), { k: 'compactErr', t: min(2), fable: true });
  assert.deepEqual(classify(L.compactFail(min(2), 'Not enough messages to compact.')), { k: 'compactErr', t: min(2), fable: false });
  assert.equal(classify(L.compactOk(min(2))), null);
  // 압축할 것이 없다 (방금 압축함): 실패가 아니다 — 압축 줄이 안 생긴다는 것만 알린다 (기한을 기다리지 않게 · FINDINGS 10.60)
  assert.deepEqual(classify(L.compactNone(min(2))), { k: 'compactNone', t: min(2) });
  const s0 = emptySummary();
  assert.deepEqual([reduce(s0, classify(L.compactNone(min(2)))).k, s0], ['compactNone', emptySummary()], '요약은 그대로');
  const s = emptySummary();
  reduce(s, classify(L.assistant(min(0), 'claude-fable-5-2')));
  reduce(s, classify(L.compactFail(min(2))));
  assert.deepEqual([s.lastFableLimit.t, s.lastFableLimit.rule, s.lastLimit], [min(2), 'compact', null]);
  assert.equal(currentOf(s).stoppedByLimit, null, '압축만 안 됐다 — 한도로 멈춘 세션으로 보지 않는다 (이어서 진행 메시지가 가지 않게)');
});

test('classify: /model · /effort 결과 이름 · 압축 · 차례 끝', () => {
  assert.deepEqual(classify(L.modelCmd(min(2), 'Opus 5.5')), { k: 'model', t: min(2), label: 'Opus 5.5' });
  assert.deepEqual(classify(L.modelCmd(min(2), 'Fable 5.1', true)), { k: 'model', t: min(2), label: 'Fable 5.1' });
  assert.deepEqual(classify(L.effortCmd(min(2), 'max')), { k: 'effort', t: min(2), level: 'max' });
  assert.deepEqual(classify(L.compact(min(3), 'manual', 410000, 18000)), { k: 'compact', t: min(3), trigger: 'manual', pre: 410000, post: 18000 });
  assert.deepEqual(classify(L.turn(min(4))), { k: 'turn', t: min(4) });
  assert.equal(classify(L.owner()), null);
  assert.equal(classify(L.lastPrompt()), null);
});

test('apiError 규칙: 그때 모델이 Fable 이면 Fable 한도 · Opus 면 아님', () => {
  const s1 = emptySummary();
  reduce(s1, classify(L.assistant(min(0), 'claude-fable-5-2')));
  assert.equal(reduce(s1, classify(L.fableLimit(min(1), 1794628800, { text: false }))).fable, true);
  const s2 = emptySummary();
  reduce(s2, classify(L.assistant(min(0), 'claude-opus-5-5')));
  assert.equal(reduce(s2, classify(L.fableLimit(min(1), 1794628800, { text: false }))).fable, false);
});

test('지금 상태: 마지막 응답 뒤의 /model · /effort 가 이긴다 (app_b 경우 · FINDINGS 10.9)', () => {
  const s = emptySummary();
  for (const l of [L.assistant(min(0), 'claude-fable-5-2', { effort: 'high' }), L.modelCmd(min(5), 'Opus 5.5'), L.effortCmd(min(6), 'max')]) reduce(s, classify(l));
  const c = currentOf(s);
  assert.equal(c.model.label, 'Opus 5.5');
  assert.equal(c.model.family, 'opus');
  assert.equal(c.effort, 'max');
  assert.equal(c.stoppedByLimit, null);
});

test('지금 상태: 한도 오류가 마지막이면 멈춤 · 그 뒤 /model 이나 응답이 있으면 아님', () => {
  const s = emptySummary();
  for (const l of [L.assistant(min(0), 'claude-fable-5-2'), L.fableLimit(min(1))]) reduce(s, classify(l));
  assert.equal(currentOf(s).stoppedByLimit.fable, true);
  reduce(s, classify(L.modelCmd(min(2), 'Opus 5.5')));
  assert.equal(currentOf(s).stoppedByLimit, null);
  const s2 = emptySummary();
  for (const l of [L.fableLimit(min(1)), L.assistant(min(3), 'claude-opus-5-5')]) reduce(s2, classify(l));
  assert.equal(currentOf(s2).stoppedByLimit, null);
});

test('지금 상태: 압축 뒤 아직 응답이 없으면 문맥 = 압축 뒤 크기', () => {
  const s = emptySummary();
  for (const l of [L.assistant(min(0), 'claude-opus-5-5', { cr: 960000 }), L.compact(min(1), 'auto', 967000, 20000)]) reduce(s, classify(l));
  assert.equal(currentOf(s).ctx, 20000);
  reduce(s, classify(L.assistant(min(2), 'claude-opus-5-5', { cc: 1000, cr: 25000 })));
  assert.equal(currentOf(s).ctx, 26002);
});

function bigTranscript(file, { limitAt = 1, fillerMB = 6 } = {}) {
  const lines = [L.owner(), L.user(min(0), 'C:\\w\\a', 'x'), L.assistant(min(0), 'claude-fable-5-2'), L.fableLimit(min(limitAt)), L.modelCmd(min(limitAt + 1), 'Opus 5.5'), L.effortCmd(min(limitAt + 1), 'max')];
  // 큰 줄들 (api-request-blob) 로 한도 오류를 끝에서 멀리 밀어낸다
  for (let i = 0; i < fillerMB * 4; i++) lines.push(L.blob(256 * 1024));
  for (let i = 0; i < 20; i++) lines.push(L.assistant(min(10 + i), 'claude-opus-5-5'), L.lastPrompt());
  lines.push(L.compact(min(40), 'auto'));
  lines.push(L.assistant(min(41), 'claude-opus-5-5', { cc: 500, cr: 30000 }));
  writeJsonl(file, lines);
}

test('처음 읽기: 끝에서 거꾸로 읽어 멀리 있는 Fable 한도 오류까지 찾는다', (t) => {
  const dir = tmp(t);
  const f = path.join(dir, `${uuid()}.jsonl`);
  bigTranscript(f, { fillerMB: 6 });
  const tr = new TranscriptTracker(f);
  assert.deepEqual(tr.update(), [], '처음 읽은 줄은 「새 기록」으로 넘기지 않는다');
  const s = tr.summary;
  assert.equal(s.lastFableLimit.t, min(1));
  assert.equal(s.lastFableLimit.resetsAt, 1794628800000);
  assert.equal(s.lastFableOk, null, '가장 최근 Fable 흔적(한도 오류)에서 멈춘다 — 그 앞의 성공은 판단에 필요 없다');
  assert.equal(s.lastAssistant.t, min(41));
  assert.equal(tr.offset, fs.statSync(f).size);
  assert.ok(tr.lastScan.bytes >= 6 * 1024 * 1024, '6MB 넘게 거슬러 올라감');
  const c = tr.current();
  assert.equal(c.model.label, 'Opus 5.5');
  assert.equal(c.ctx, 30502);
});

test('이어 읽기: 새로 붙은 줄만 · 끝의 반쪽 줄은 다음에 · 줄이 줄면 처음부터', (t) => {
  const dir = tmp(t);
  const f = path.join(dir, `${uuid()}.jsonl`);
  writeJsonl(f, [L.assistant(min(0), 'claude-opus-5-5')]);
  const tr = new TranscriptTracker(f);
  tr.update();
  const off1 = tr.offset;
  appendJsonl(f, [L.assistant(min(1), 'claude-opus-5-5'), L.fableLimit(min(2))]);
  const half = JSON.stringify(L.assistant(min(3), 'claude-opus-5-5'));
  fs.appendFileSync(f, half.slice(0, 40)); // 쓰는 중인 줄
  const got = tr.update();
  assert.deepEqual(
    got.map((r) => r.k),
    ['a', 'limit'],
  );
  assert.equal(got[1].fable, true);
  assert.ok(tr.offset > off1);
  assert.equal(tr.offset, fs.statSync(f).size - 40);
  fs.appendFileSync(f, `${half.slice(40)}\n`);
  assert.deepEqual(
    tr.update().map((r) => r.k),
    ['a'],
  );
  assert.equal(tr.current().stoppedByLimit, null);
  // 파일이 줄었다 (다시 쓰임) → 처음부터 다시 읽음
  writeJsonl(f, [L.assistant(min(9), 'claude-sonnet-5-5')]);
  tr.update();
  assert.equal(tr.current().model.label, 'Sonnet 5.5');
});

test('저장한 위치에서 잇는다 · 형식이 깨진 줄은 세기만 한다', (t) => {
  const dir = tmp(t);
  const f = path.join(dir, `${uuid()}.jsonl`);
  writeJsonl(f, [L.assistant(min(0), 'claude-opus-5-5')]);
  const a = new TranscriptTracker(f);
  a.update();
  const saved = JSON.parse(JSON.stringify(a.save()));
  appendJsonl(f, ['{"type":"assistant", broken', L.fableLimit(min(1))]);
  const b = new TranscriptTracker(f, { offset: saved.offset, summary: saved.summary });
  const got = b.update();
  assert.equal(got.length, 1);
  assert.equal(got[0].k, 'limit');
  assert.equal(b.parseFails, 1);
  assert.equal(b.summary.lastAssistant.t, min(0), '저장해 둔 요약을 이어 받음');
});

test('findTranscript: projects/*/<id>.jsonl · id 형식이 아니면 찾지 않는다', (t) => {
  const home = fakeHome(t);
  const sid = uuid();
  const f = transcriptPath(home, 'C:\\w\\proj', sid);
  writeJsonl(f, [L.user(min(0), 'C:\\w\\proj', sid)]);
  assert.equal(findTranscript(home, sid), f);
  assert.equal(findTranscript(home, '..\\..\\x'), null);
  assert.equal(findTranscript(home, uuid()), null);
});

test('hasConversation: 기록의 cwd 로 맞춘다 (폴더 이름 규칙에 기대지 않음)', (t) => {
  const home = fakeHome(t);
  const sid = uuid();
  writeJsonl(path.join(home, 'projects', 'anything-name', `${sid}.jsonl`), [L.owner(), L.user(min(0), 'C:\\w\\has', sid)]);
  assert.equal(hasConversation(home, 'C:\\w\\has'), true);
  assert.equal(hasConversation(home, 'C:\\W\\HAS\\'), true);
  assert.equal(hasConversation(home, 'C:\\w\\none'), false);
  // 막 생긴 기록(아직 cwd 줄 전)은 기억하지 않고 다음에 다시 읽는다
  const fresh = path.join(home, 'projects', 'anything-name', `${uuid()}.jsonl`);
  writeJsonl(fresh, [L.owner()]);
  assert.equal(hasConversation(home, 'C:\\w\\new'), false);
  appendJsonl(fresh, [L.user(min(1), 'C:\\w\\new', 'x')]);
  assert.equal(hasConversation(home, 'C:\\w\\new'), true);
});
