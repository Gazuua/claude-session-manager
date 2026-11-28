'use strict';
/* 오늘 한 일 (SPEC 14.13) · 쉴 때 압축 예정 (SPEC 6.6) — 사용자 승인 2026-11-28 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { L, writeJsonl } = require('./helpers.js');
const { TranscriptTracker } = require('../src/claude/transcripts.js');
const { classify, reduce, emptySummary, currentOf } = require('../src/claude/transcript-lines.js');
const { idleCompactAt, todayOf } = require('../src/engine/views.js');
const { countCommits } = require('../src/lib/git.js');
const { makeMonitor } = require('./kit.js');

const KST0 = Date.parse('2026-11-27T15:00:00Z'); // 2026-11-28 0시 (서울)
const MIN = 60_000;
const at = (ms) => new Date(ms).toISOString();
const reply = (ms, extra = {}) => ({ ...L.assistant(0, 'claude-fable-5-2'), timestamp: at(ms), ...extra });

test('처음 세기 (scanDay): 이 세션 응답 줄 사이가 5분 이하인 구간의 합 · 오늘 압축 수 · 어제 줄 · 부속 에이전트는 빼고 · 한 시간 넘게 이른 줄에서 멈춤', (t) => {
  const { cfg } = makeMonitor(t, {});
  const file = path.join(cfg.dataDir, 's.jsonl');
  writeJsonl(file, [
    reply(KST0 - 3 * 3600_000), // 어제 (여기서 멈춘다)
    reply(KST0 - 2 * MIN),
    reply(KST0 + 1 * MIN), // 0시를 넘는 구간은 0시 뒤만 (앞 줄이 어제라 더하지 않음)
    reply(KST0 + 3 * MIN), // +2분
    reply(KST0 + 4 * MIN, { isSidechain: true }), // 부속 에이전트는 이 세션 응답이 아니다
    reply(KST0 + 6 * MIN), // +3분
    L.compact(KST0 + 7 * MIN),
    reply(KST0 + 30 * MIN), // 24분 쉼 — 안 더함
    reply(KST0 + 34 * MIN), // +4분
  ]);
  const tr = new TranscriptTracker(file);
  tr.update();
  assert.deepEqual(tr.scanDay(KST0), { work: 9 * MIN, compacts: 1 });
});

test('감시: 처음 한 번 채우고 · 「작업 중」 시간은 점검마다 (1분까지) · 압축은 새 줄로 · 알림 줄로 안 쉴 때 압축은 두 번 세지 않음 · 날이 바뀌면 새로', (t) => {
  const { mon, state, cfg } = makeMonitor(t, {});
  const tr = { scanDay: (since) => (assert.equal(since, KST0), { work: 30 * MIN, compacts: 1 }) };
  mon.records.fillDay({ id: 'a' }, tr, KST0 + 5 * 3600_000);
  assert.deepEqual(state.days.a, { key: '2026-11-28', work: 30 * MIN, compacts: 1 });
  const busy = [{ id: 'a', status: 'busy' }, { id: 'b', status: 'idle' }];
  const t1 = KST0 + 6 * 3600_000;
  mon.records.countBusy(busy, t1); // 처음은 잴 앞 점검이 없다
  mon.records.countBusy(busy, t1 + 5000);
  mon.records.countBusy(busy, t1 + 5000 + 10 * MIN); // 데몬이 멈췄던 사이 — 1분까지만
  assert.equal(state.days.a.work, 30 * MIN + 5000 + MIN);
  assert.equal(state.days.b, undefined, '대기는 안 셈');
  mon.records.countDay({ id: 'a' }, { k: 'compact', t: t1, trigger: 'auto' });
  mon.records.countDay({ id: 'a' }, { k: 'compact', t: t1, trigger: 'idle', note: true });
  assert.equal(state.days.a.compacts, 2);
  mon.records.countDay({ id: 'a' }, { k: 'compact', t: KST0 + 86_400_000 + MIN, trigger: 'manual' });
  assert.deepEqual(state.days.a, { key: '2026-11-29', work: 0, compacts: 1 });
  mon.records.countDay({ id: 'a' }, { k: 'compact', t: t1, trigger: 'auto' });
  assert.equal(state.days.a.compacts, 1, '늦게 읽힌 어제 줄은 버림');
  // 화면 값: 오늘 것만 · 커밋은 git reflog · 다 0 이면 없음
  const tz = cfg.fableReset.tz;
  assert.deepEqual(todayOf(state.days.a, { today: 3 }, tz, KST0 + 86_400_000 + 2 * MIN), { work: 0, compacts: 1, commits: 3 });
  assert.equal(todayOf(state.days.a, null, tz, KST0 + 2 * 86_400_000), null, '어제 칸');
  assert.equal(todayOf({ key: '2026-11-28', work: 30_000, compacts: 0 }, { today: 0 }, tz, KST0 + MIN), null, '1분 미만');
});

test('git: reflog 에서 오늘 만든 커밋 (새것부터 · amend · checkout · reset 은 빼고 · 어제에서 멈춤)', () => {
  const s = (ms) => Math.floor(ms / 1000);
  const out = [
    `HEAD@{${s(KST0 + 50 * MIN)}}\tcommit: 오늘 둘째..`,
    `HEAD@{${s(KST0 + 40 * MIN)}}\tcommit (amend): 고침`,
    `HEAD@{${s(KST0 + 30 * MIN)}}\tcheckout: moving fr..`,
    `HEAD@{${s(KST0 + 20 * MIN)}}\tcommit (merge): Mer..`,
    `HEAD@{${s(KST0 + 10 * MIN)}}\treset: moving to HE..`,
    `HEAD@{${s(KST0 + 5 * MIN)}}\tcommit (initial): ..`,
    `HEAD@{${s(KST0 - 10 * MIN)}}\tcommit: 어제`,
  ].join('\n');
  assert.equal(countCommits(out, KST0), 3);
  assert.equal(countCommits('', KST0), 0);
});

/** 쉴 때 압축 예정: 대기 · 1시간 캐시 · 문맥 기준 이상 · 그 뒤 압축 없음 → 마지막 응답 + 54분 */
test('쉴 때 압축 예정: 마지막 응답 + 54분 · 띄울 때 받은 사양(끔 · 10만) · 5분 캐시 · 작업 중 · 이미 압축 · 한참 지남은 없음', () => {
  const sum = emptySummary();
  const cc1h = { ...L.assistant(0, 'claude-fable-5-2'), timestamp: at(KST0) };
  cc1h.message = { ...cc1h.message, usage: { input_tokens: 10, cache_read_input_tokens: 250_000, cache_creation_input_tokens: 1000, cache_creation: { ephemeral_1h_input_tokens: 1000, ephemeral_5m_input_tokens: 0 } } };
  reduce(sum, classify(cc1h));
  const cur = currentOf(sum);
  assert.equal(cur.ttl, '1h');
  const v = { status: 'idle', wrapper: true };
  const st = { launchedSpec: { autocompact: { enabled: true, window: 'auto', idle: 'on' } } };
  assert.equal(idleCompactAt(v, cur, st, KST0 + MIN), KST0 + 54 * MIN);
  assert.equal(idleCompactAt({ ...v, status: 'busy' }, cur, st, KST0 + MIN), null);
  assert.equal(idleCompactAt(v, cur, { launchedSpec: { autocompact: { enabled: true, idle: 'off' } } }, KST0), null, '쉴 때 압축 끔');
  assert.equal(idleCompactAt(v, cur, { launchedSpec: { autocompact: { enabled: false } } }, KST0), null, '자동 압축 끔');
  assert.equal(idleCompactAt(v, { ...cur, ctx: 150_000 }, st, KST0), null, '20만 아래');
  assert.equal(idleCompactAt(v, { ...cur, ctx: 150_000 }, { launchedSpec: { autocompact: { enabled: true, idle: '100k' } } }, KST0), KST0 + 54 * MIN, '10만부터');
  assert.equal(idleCompactAt(v, { ...cur, ctx: 150_000 }, {}, KST0), null, '사양 없음(손으로 띄움) = 기본 20만');
  assert.equal(idleCompactAt(v, { ...cur, ttl: '5m' }, st, KST0), null, '5분 캐시');
  assert.equal(idleCompactAt(v, { ...cur, compactAt: KST0 + MIN }, st, KST0 + 2 * MIN), null, '그 뒤 압축함');
  assert.equal(idleCompactAt(v, cur, st, KST0 + 55 * MIN), KST0 + 54 * MIN, '막 지남 = 곧');
  assert.equal(idleCompactAt(v, cur, st, KST0 + 57 * MIN), null, '한참 지났는데 안 함');
  // 캐시를 새로 쓰지 않은 응답(읽기만)은 앞에서 안 길이를 그대로
  reduce(sum, classify({ ...L.assistant(0, 'claude-fable-5-2'), timestamp: at(KST0 + 2 * MIN) }));
  assert.equal(currentOf(sum).ttl, '1h');
});
