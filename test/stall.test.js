'use strict';
/* 멈춘 세션 (engine/stall.js · SPEC 14.10 · 사용자 승인 2026-11-28) */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { StallWatch } = require('../src/engine/stall.js');
const { TranscriptTracker } = require('../src/claude/transcripts.js');
const { buildConfig } = require('../src/config.js');

const MIN = 60_000;
const T = Date.parse('2026-11-28T03:00:00Z');

function watch({ subAt = 0, stall } = {}) {
  const logs = [];
  const m = {
    cfg: { stall: stall || { replyMinutes: 15, toolMinutes: 60 } },
    events: { append: (r) => logs.push(r) },
    records: { trackers: new Map([['sid', { subagentAt: () => subAt }]]) },
  };
  return { w: new StallWatch(m), logs };
}
const view = (status = 'busy') => ({ id: 'a', status });
const ent = (statusUpdatedAt = T - 90 * MIN) => ({ sessionId: 'sid', statusUpdatedAt });

test('응답 없음: 도구 결과 · 사용자 말 뒤로 15분 넘게 기록이 그대로 → 표시 · 경고 한 번 · 다시 움직이면 사라지고 다음 멈춤은 또 알린다', () => {
  const { w, logs } = watch();
  const cur = { lastAt: T - 20 * MIN, tool: true, fileAt: T - 16 * MIN }; // 도구 호출 뒤에 결과가 붙었다 = 모델 응답을 기다림
  const v = view();
  w.tick([v], [{ cur, ent: ent() }], T);
  assert.deepEqual(v.stall, { at: T - 16 * MIN, kind: 'reply' });
  assert.deepEqual([logs[0].action, logs[0].level, logs[0].text], ['멈춘 듯', 'warn', '응답 없음 · 16분째 기록 없음']);
  w.tick([view()], [{ cur, ent: ent() }], T + MIN);
  assert.equal(logs.length, 1, '같은 멈춤은 한 번만');
  const v2 = view();
  w.tick([v2], [{ cur: { ...cur, fileAt: T + MIN }, ent: ent() }], T + 2 * MIN);
  assert.equal(v2.stall, null, '다시 움직임');
  w.tick([view()], [{ cur: { ...cur, fileAt: T + MIN }, ent: ent() }], T + 17 * MIN);
  assert.equal(logs.length, 2, '다음 멈춤');
});

test('도구 실행: 마지막 줄이 도구 호출이면 60분까지 기다린다 (Monitor 기다림 · 긴 명령) · 부속 에이전트 기록이 늘고 있으면 멈춘 것이 아니다', () => {
  const tool = { lastAt: T - 30 * MIN, tool: true, fileAt: T - 30 * MIN };
  const a = watch();
  const v = view();
  a.w.tick([v], [{ cur: tool, ent: ent() }], T);
  assert.equal(v.stall, null, '30분 · 도구');
  a.w.tick([v], [{ cur: tool, ent: ent() }], T + 31 * MIN);
  assert.equal(v.stall.kind, 'tool');
  assert.match(a.logs[0].text, /^도구 실행 · 61분째/);
  const b = watch({ subAt: T - 2 * MIN });
  const v2 = view();
  b.w.tick([v2], [{ cur: tool, ent: ent() }], T + 31 * MIN);
  assert.equal(v2.stall, null, '부속 에이전트가 일하는 중');
});

test('보지 않는 것: 셸(턴은 끝남) · 답 대기 · 꺼짐 · 상태가 막 바뀜 · 기준 0 = 끔', () => {
  const cur = { lastAt: T - 90 * MIN, tool: false, fileAt: T - 90 * MIN };
  const { w, logs } = watch();
  for (const st of ['shell', 'ask', 'idle', 'off']) {
    const v = view(st);
    w.tick([v], [{ cur, ent: ent() }], T);
    assert.equal(v.stall, null, st);
  }
  const v = view();
  w.tick([v], [{ cur, ent: ent(T - MIN) }], T);
  assert.equal(v.stall, null, '방금 작업 중이 됐다');
  w.tick([view()], [{ cur, ent: null }], T);
  const off = watch({ stall: { replyMinutes: 0, toolMinutes: 0 } });
  const v3 = view();
  off.w.tick([v3], [{ cur, ent: ent() }], T);
  assert.equal(v3.stall, null);
  assert.equal(logs.length + off.logs.length, 0);
});

test('기록: 마지막 응답 줄의 도구 호출 · 파일이 바뀐 때 · 부속 에이전트 기록(<세션>/subagents) 가장 늦은 때', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'csm-stall-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'sid.jsonl');
  const line = { type: 'assistant', timestamp: '2026-11-28T03:00:00Z', message: { model: 'claude-opus-5-5', usage: { input_tokens: 1 }, content: [{ type: 'tool_use', name: 'Bash', input: {} }] } };
  fs.writeFileSync(file, `${JSON.stringify(line)}\n`);
  const tr = new TranscriptTracker(file);
  tr.update();
  const cur = tr.current();
  assert.equal(cur.tool, true);
  assert.ok(cur.fileAt > 0);
  assert.equal(tr.subagentAt(), 0, '부속 에이전트 없음');
  fs.mkdirSync(path.join(dir, 'sid', 'subagents'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'sid', 'subagents', 'agent-x.jsonl'), '{}\n');
  assert.ok(tr.subagentAt() > 0);
});

test('설정: stall 기본 15 · 60 · 0 ~ 1440', () => {
  assert.deepEqual(buildConfig({}).stall, { replyMinutes: 15, toolMinutes: 60 });
  assert.throws(() => buildConfig({ stall: { replyMinutes: -1, toolMinutes: 60 } }), /stall/);
});

test('막 다시 뜬 세션은 멈춘 것이 아니다: 세션 파일에 상태 값이 아직 없고(작업 중으로 읽힘) 기록은 옛것이어도 · 뜬 지 15분이 넘어야 본다', () => {
  const { w, logs } = watch();
  const cur = { lastAt: T - 76 * MIN, tool: false, fileAt: T - 76 * MIN }; // 76분 쉬던 대화를 다시 띄웠다
  const fresh = { sessionId: 'sid', startedAt: T - 1000 }; // 1초 전에 뜸 · statusUpdatedAt 없음
  const v = view();
  w.tick([v], [{ cur, ent: fresh }], T);
  assert.deepEqual([v.stall, logs.length], [null, 0]);
  const v2 = view();
  w.tick([v2], [{ cur, ent: fresh }], T + 16 * MIN);
  assert.deepEqual([v2.stall, logs.length], [{ at: T - 1000, kind: 'reply' }, 1], '뜬 뒤로 16분째 응답이 없으면 그때는 멈춘 것');
});
