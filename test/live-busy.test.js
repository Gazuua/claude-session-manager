'use strict';
/* 하던 일을 끊지 않고 명령 넣기 (SPEC 8.3 · FINDINGS 10.89 · 사용자 지적 2026-12-31 「대부분은 굳이 중지하고 명령어 칠 필요 없는데 중지하고 바꾸더라」)
 *   - 언제: 자동 압축은 언제든 · effort · Ultracode 는 작업 중에도 · 모델은 「지금」이면 작업 중에도 · 먼저 압축할 것이 있으면 차례가 끝나고
 *   - 치는 것은 화면을 보고: 질문 창 · 쓰던 글이 있으면 치지 않는다 (win/prompt.js)
 *   - 확인: 작업 중에 친 것의 결과 줄은 차례가 끝나야 적힌다 → 화면에서 본 것으로 · 못 봤으면 차례가 끝날 때까지 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { sessionFile, writeJsonl, appendJsonl, transcriptPath, uuid, L } = require('./helpers.js');
const { makeMonitor } = require('./kit.js');
const { boxOf, said, asksConfirm } = require('../src/win/prompt.js');
const { sendCommand } = require('../src/win/console-input.js');
const { classify, emptySummary, reduce, currentOf } = require('../src/claude/transcript-lines.js');

const T0 = Date.parse('2026-12-31T06:00:00Z');
const MIN = 60_000;
const WSTART = '134389000000000200';
const PSTART = '134389000000000100';
const AC = { enabled: true, window: 'auto', idle: 'on' };
const OPUS = { modelKey: 'opus', model: 'opus', effort: 'max', autocompact: AC, ultracode: false, live: 1 };
const typed = (x) => x.calls.inputs.map(([, o]) => (o.esc ? 'ESC' : o.text));
/** 2.1.358: 명령의 결과 줄 (system · local_command · commandRun) */
const out = (t, command, args, s) => ({ type: 'system', subtype: 'local_command', content: `<local-command-stdout>${s}</local-command-stdout>`, commandRun: { command, args }, timestamp: new Date(t).toISOString() });

/** 슬롯 a: 래퍼 탭(200)의 claude(100) — status 로 떠 있음 · 문맥 ctx */
function world(t, { status = 'busy', ctx = 50_000, answer = 'done', state = {} } = {}) {
  const procs = new Map([
    [200, { start: WSTART, name: 'node', ppid: 1, cmdline: 'node C:\\csm\\bin\\tab.js --slot a' }],
    [100, { start: PSTART, name: 'claude', ppid: 200 }],
  ]);
  const w = makeMonitor(t, {
    slots: [{ id: 'a', title: 'a', dir: 'a' }],
    config: { dryRun: false, compactEnabled: true, restartGapSec: 0, liveInput: true, idleDebounceSec: 45 },
    now: T0,
    state: { mode: 'opus', resumeOnRestart: 'all', ...state },
    ppid: (pid) => (procs.get(pid) || {}).ppid ?? 1,
    procQuery: async (pids) => new Map(pids.filter((p) => procs.has(p)).map((p) => [p, procs.get(p)])),
  });
  w.mon.sleepFn = async () => {};
  const x = { ...w, answer };
  w.mon.sendCommandFn = async (pid, o) => {
    if (x.answer !== 'draft' && x.answer !== 'covered') w.calls.inputs.push([pid, o]);
    else x.refused = (x.refused || 0) + 1;
    return x.answer;
  };
  const sid = uuid();
  const cwd = path.join(w.ws, 'a');
  const file = transcriptPath(w.home, cwd, sid);
  writeJsonl(file, [L.assistant(T0 - MIN, 'claude-opus-5-6', { cc: 0, cr: ctx - 2 })]);
  w.state.slots.a = { wrapperPid: 200, wrapperStart: WSTART, sessionId: sid, launchedSpec: OPUS };
  x.put = (s, extra = {}) => sessionFile(w.home, { pid: 100, sessionId: sid, cwd, status: s, startedAt: T0 - 3600e3, procStart: PSTART, extra: { statusUpdatedAt: w.getNow(), updatedAt: w.getNow(), ...extra } });
  x.put(status, status === 'waiting' ? { waitingFor: 'input needed' } : {});
  w.mon.report({ slot: 'a', event: 'claude-start', wrapperPid: 200, claudePid: 100 });
  w.state.slots.a.launchedSpec = OPUS;
  x.evs = () => w.events.read({ limit: 50 }).reverse().map((e) => [e.action, e.text || '']);
  x.go = async (ms = 0, n = 2) => {
    w.setNow(w.getNow() + ms);
    for (let i = 0; i < n; i++) await w.mon.tick();
  };
  return Object.assign(x, { file, cwd, view: () => w.mon.viewById('a'), st: () => w.state.slots.a, line: (o) => appendJsonl(file, [o]) });
}

test('작업 중 effort · Ultracode: 「쉴 때」여도 바로 넣는다 — 끊지 않고 · 이어서 진행도 없이 · 화면에서 결과를 봤으면 바로 적용', async (t) => {
  const x = world(t);
  await x.go();
  assert.equal(x.view().status, 'busy');
  assert.equal(x.mon.updateSlotSettings('a', { effort: 'high', ultracode: true, apply: 'idle' }).ok, true);
  await x.go();
  assert.deepEqual([typed(x), x.calls.kills], [['/effort high', '/effort ultracode'], []]);
  assert.deepEqual(x.calls.inputs.map(([, o]) => [o.seen, o.blind]), [['Set effort level to high', false], ['Ultracode on', false]], '작업 중에는 입력칸을 못 찾으면 치지 않는다');
  assert.deepEqual([x.st().launchedSpec.effort, x.st().launchedSpec.ultracode, x.st().liveApply, x.view().pending], ['high', true, undefined, false]);
  assert.deepEqual(x.evs().slice(-2).map(([a, s]) => `${a} · ${s}`), ['설정 · effort high · Ultracode 켬', '적용 · Opus · high · Ultracode · 설정 변경(effort high · Ultracode 켬)']);
});

test('작업 중에 넣은 effort 는 다음 메시지부터다: 하던 차례의 응답은 옛 effort — 화면은 넣은 값으로 · 차례가 끝나도', async (t) => {
  const x = world(t);
  await x.go();
  x.mon.updateSlotSettings('a', { effort: 'high' });
  await x.go();
  const at = x.getNow();
  x.line(L.assistant(at + 5000, 'claude-opus-5-6', { effort: 'max' }));
  await x.go(6000);
  assert.equal(x.view().actual.effort, 'high');
  // 차례가 끝나면 그때 결과 줄이 적힌다 (친 때의 시각으로) — 데몬의 것이다 (「탭에서 바꿈」이 아니다)
  x.line({ type: 'system', subtype: 'turn_duration', timestamp: new Date(at + 9000).toISOString() });
  x.line(out(at + 200, 'effort', 'high', 'Set effort level to high (saved as your default for new sessions): x'));
  x.put('idle');
  await x.go(10_000);
  assert.deepEqual([x.view().manual, x.evs().some(([a]) => a === '탭에서 effort')], [false, false]);
});

test('한 차례 안에서 두 번 바꾸면: 끝날 때 한꺼번에 적히는 결과 줄 둘 다 데몬의 것이다 — 「탭에서 effort」로 적지 않는다', async (t) => {
  const x = world(t);
  await x.go();
  const at = [];
  for (const effort of ['high', 'low']) {
    x.mon.updateSlotSettings('a', { effort });
    await x.go(1000);
    at.push(x.getNow());
  }
  assert.deepEqual(typed(x), ['/effort high', '/effort low']);
  ['high', 'low'].forEach((e, i) => x.line(out(at[i] + 100, 'effort', e, `Set effort level to ${e} (saved as your default for new sessions): x`)));
  x.put('idle');
  await x.go(5000);
  assert.deepEqual([x.evs().filter(([a]) => a === '탭에서 effort'), x.view().manual], [[], false]);
  x.line(out(x.getNow() + 60_000, 'effort', 'high', 'Set effort level to high (saved as your default for new sessions): x'));
  await x.go(61_000);
  assert.deepEqual([x.evs().at(-1), x.view().manual], [['탭에서 effort', 'high'], true], '나중에 사람이 친 같은 값은 사람의 것');
});

test('작업 중 모델: 「쉴 때」는 하던 일을 지금 모델로 마친 뒤 · 「지금」은 끊지 않고 바로 (다음 응답부터 새 모델)', async (t) => {
  const x = world(t);
  await x.go();
  x.mon.updateSlotSettings('a', { model: 'sonnet', apply: 'idle' });
  await x.go(MIN);
  assert.deepEqual(typed(x), [], '쉴 때를 기다린다');
  x.mon.updateSlotSettings('a', { model: 'fable', apply: 'now' });
  await x.go();
  assert.deepEqual([typed(x), x.calls.kills, x.st().launchedSpec.modelKey], [['/model fable', '/effort auto'], [], 'fable']);
  assert.equal(await x.mon.wouldCut('a'), false, '「지금」이어도 끊기지 않는다 — 화면이 경고 창을 띄우지 않는다');
});

test('작업 중 모델 「지금」인데 문맥이 크면: 끊지 않고 차례가 끝나기를 기다렸다가 압축 → 모델', async (t) => {
  const x = world(t, { ctx: 400_000 });
  await x.go();
  x.mon.updateSlotSettings('a', { model: 'sonnet', apply: 'now' });
  await x.go(MIN);
  assert.deepEqual(typed(x), [], '하던 일을 끊고 압축하지 않는다');
  x.put('idle');
  await x.go(4000);
  assert.deepEqual(typed(x), ['/compact']);
  x.line(L.compact(x.getNow(), 'manual', 400_000, 30_000));
  await x.go(1000, 3);
  assert.deepEqual(typed(x).slice(0, 2), ['/compact', '/model sonnet']);
});

test('자동 압축 · 쉴 때 압축: 설정 파일만 고친다 — 작업 중에도 · 질문 창이 떠 있어도 바로 · 아무것도 치지 않는다', async (t) => {
  for (const status of ['busy', 'waiting']) {
    const x = world(t, { status });
    fs.mkdirSync(x.cwd, { recursive: true });
    await x.go();
    x.mon.updateSlotSettings('a', { autocompact: { enabled: true, window: '1m', idle: 'on' }, apply: 'now' });
    await x.go();
    assert.deepEqual([typed(x), x.calls.kills, x.view().pending], [[], [], false], status);
    assert.equal(JSON.parse(fs.readFileSync(path.join(x.cwd, '.claude', 'settings.local.json'), 'utf8')).env.CLAUDE_CODE_AUTO_COMPACT_WINDOW, '1000000');
    assert.doesNotMatch(x.evs().at(-1)[1], /이어서 진행/);
  }
});

test('질문 창이 떠 있으면 치지 않는다 (친 글이 그 질문의 답이 된다) — 「지금」이어도 답한 뒤에', async (t) => {
  const x = world(t, { status: 'waiting' });
  await x.go();
  assert.equal(x.view().status, 'ask');
  x.mon.updateSlotSettings('a', { effort: 'high', apply: 'now' });
  await x.go(MIN);
  assert.deepEqual([typed(x), x.view().pending], [[], true]);
  x.put('busy');
  await x.go(1000);
  assert.deepEqual(typed(x), ['/effort high']);
});

test('지금 압축은 전처럼 끊고 한다 (/compact 는 차례가 끝나야 돈다)', async (t) => {
  const x = world(t, { ctx: 400_000 });
  await x.go();
  assert.equal(x.mon.requestRestart('a', { compact: true, now: true }).ok, true);
  await x.go();
  assert.deepEqual(typed(x), ['ESC', '/compact']);
});

test('화면에서 결과를 못 봤으면: 차례가 끝날 때까지 기다린다 — 작업 중에 「확인 안 됨」으로 다시 띄우지 않는다', async (t) => {
  const x = world(t, { answer: 'sent' });
  await x.go();
  x.mon.updateSlotSettings('a', { effort: 'high' });
  await x.go();
  const at = x.getNow();
  for (let i = 0; i < 10; i++) await x.go(MIN, 1);
  assert.deepEqual([typed(x).length, !!x.st().liveApply, x.calls.kills], [1, true, []], '10분째 일하는 중');
  x.line(out(at + 100, 'effort', 'high', 'Set effort level to high (saved as your default for new sessions): x'));
  x.put('idle');
  await x.go(1000);
  assert.deepEqual([x.st().liveApply, x.st().launchedSpec.effort, x.view().manual], [undefined, 'high', false]);
  // 차례가 끝나고도 20초 동안 없으면 그때 다시 띄워 맞춘다
  x.put('busy');
  await x.go(1000);
  x.mon.updateSlotSettings('a', { effort: 'low' });
  await x.go(MIN);
  x.put('idle');
  await x.go(1000);
  assert.equal(x.evs().some(([a]) => a === '적용 확인 안 됨'), false);
  await x.go(25_000);
  assert.equal(x.evs().some(([a]) => a === '적용 확인 안 됨'), true);
});

test('입력칸에 쓰던 글이 있으면 넣지 않고 기다린다: 알림은 한 번 · 다 쓰면 들어간다 · 다시 띄우지 않는다', async (t) => {
  const x = world(t, { status: 'idle', answer: 'draft' });
  await x.go(MIN);
  x.mon.updateSlotSettings('a', { effort: 'high' });
  for (let i = 0; i < 40; i++) await x.go(5000, 1);
  assert.deepEqual(x.evs().filter(([a]) => a === '적용 보류'), [['적용 보류', '입력칸에 쓰던 글']]);
  assert.deepEqual([x.calls.kills, x.view().pending], [[], true]);
  x.answer = 'done';
  await x.go(5000);
  assert.deepEqual([typed(x), x.view().pending], [['/effort high'], false]);
});

test('자동 전환은 쓰던 글을 1분까지만 기다린다 — 한도에 걸린 세션이 쓰다 만 글 때문에 밤새 서 있지 않게', async (t) => {
  const x = world(t, { status: 'idle', answer: 'draft', state: { mode: 'fable' } });
  x.st().launchedSpec = { ...OPUS, modelKey: 'fable', model: 'fable', effort: null };
  x.line(L.assistant(T0 - 5000, 'claude-fable-5-2', { cc: 0, cr: 40_000 }));
  await x.go();
  x.line(L.fableLimitHit(x.getNow(), Math.round(T0 / 1000) + 3 * 86400));
  await x.go(1000);
  assert.deepEqual([x.refused > 0, x.calls.kills], [true, []]);
  for (let i = 0; i < 16; i++) await x.go(5000, 1);
  assert.deepEqual(x.calls.kills, [100]);
});

/* ───── 화면에서 입력칸 읽기 ───── */

const R = '─'.repeat(40);
const screen = (lines, cx, cy, cursor = true) => ({ lines, cx, cy, cursor });

test('입력칸: 비었나 · 쓰던 글이 있나 · 지금 글을 받을 수 있나 (2.1.358 에서 본 모양)', () => {
  const foot = ['  Model : Opus 5.6', '  ⏵⏵ bypass permissions on'];
  assert.deepEqual(boxOf(screen(['● 안녕', '', `${R} 이름 ──`, '❯', R, ...foot], 2, 3)), { text: '', empty: true });
  assert.deepEqual(boxOf(screen([R, '❯ Try "how do I log an error?"', R, ...foot], 2, 1)).empty, true, '흐린 안내 글 — 커서가 맨 앞이다');
  assert.deepEqual(boxOf(screen([R, '❯ 쓰던 글', R, ...foot], 9, 1)), { text: '쓰던 글', empty: false });
  assert.deepEqual(boxOf(screen([R, '❯ /effort max', R, ...foot], 13, 1)), { text: '/effort max', empty: false }, '친 글이 그대로 들어갔다');
  assert.deepEqual(boxOf(screen([R, '❯ 첫 줄', '  /effort max', R, ...foot], 13, 2)), { text: '첫 줄\n/effort max', empty: false }, '여러 줄로 쓰던 글');
  // 글을 받을 수 없는 때
  assert.equal(boxOf(screen([R, '  Ask · 색', '  색?', '  ❯ 1. 빨강', '    2. 파랑', '  enter to select · esc to cancel'], 2, 3, false)), null, '질문 창');
  assert.equal(boxOf(screen([R, '  Switch model?', '  ❯ 1. Yes, switch to Haiku 5.5', '  enter to confirm · esc to cancel', R, '❯', R, ...foot], 2, 2, false)), null, '확인 창 — 입력칸이 보여도 커서가 숨었다');
  assert.equal(boxOf(screen([R, '  Settings  Status', '  ❯ 찾기', R, '❯', R, ...foot], 4, 2)), null, '설정 창 — 커서가 그 창 안에 있다');
  assert.equal(boxOf(screen(['PS C:\\w>'], 8, 0)), null);
});

test('결과 글 · 확인 창: 대화 안의 같은 글과 섞이지 않는다', () => {
  const S = 'Set effort level to max';
  assert.equal(said(screen([`● 로그에 ${S} 라고 나온다`, R, '❯', R, '  Model : Opus 5.6'], 2, 2), S), 0);
  assert.equal(said(screen([R, '❯', R, '  Model : Opus 5.6', `        ${S} (saved as your default)`], 2, 1), S), 1, '작업 중 — 입력칸 아래');
  assert.equal(said(screen(['❯ /effort max', `  ⎿  ${S} (saved as your default)`, R, '❯', R], 2, 3), S), 1, '쉬는 중 — 대화에');
  assert.equal(asksConfirm(screen([R, '  Switch model?', '  ❯ 1. Yes, switch to Haiku 5.5', R, '❯', R], 2, 2, false)), true);
  assert.equal(asksConfirm(screen(['  Switch model?', R, '❯', R], 2, 2, true)), false, '커서가 입력칸에 있으면 창이 아니다');
  assert.equal(asksConfirm(screen([R, '  Ask · 색', '  ❯ 1. 빨강'], 2, 2, false)), false, '다른 질문에는 Enter 를 누르지 않는다');
});

test('슬래시 명령만 받는다 (한 줄 · 글자만) · 답은 그대로 돌려준다', async () => {
  const asked = [];
  const run = async (q) => (asked.push(q), 'draft');
  assert.equal(await sendCommand(500, { text: '/effort max', seen: 'x', waitMs: 100 }, { run }), 'draft');
  assert.deepEqual(asked, [{ op: 'command', pid: 500, text: '/effort max', seen: 'x', waitMs: 100, blind: false }]);
  for (const text of ['안녕', 'ls', '/', '/a\nb', `/${'x'.repeat(300)}`, undefined]) await assert.rejects(sendCommand(500, { text }, { run }));
  await assert.rejects(sendCommand(4, { text: '/compact' }, { run }));
  assert.equal(asked.length, 1);
});

/* ───── 기록 ───── */

test('기록: 작업 중에 친 /effort 는 그 차례가 끝나면 지금 값이다 · 2.1.358 의 Ultracode 결과 줄도 읽는다', () => {
  assert.deepEqual(classify(out(T0, 'effort', 'ultracode off', 'Ultracode off. Effort stays medium.')), { k: 'ultra', t: T0, on: false });
  assert.deepEqual(classify(out(T0, 'effort', 'ultracode', 'Ultracode on (this session only): x')), { k: 'ultra', t: T0, on: true });
  assert.equal(classify(out(T0, 'effort', 'ultracode', 'Ultracode needs dynamic workflows turned on (see /config).')), null);
  const s = emptySummary();
  const a = (t) => reduce(s, { k: 'a', t: T0 + t, model: 'claude-opus-5-6', effort: 'low', ctx: 1 });
  const turn = (t) => reduce(s, { k: 'turn', t: T0 + t });
  a(1000);
  turn(1100); // 앞 차례
  a(5000);
  a(9000);
  turn(9100); // 이번 차례 — 6초에 /effort high 를 쳤다 (적히는 것은 끝나고)
  reduce(s, { k: 'effort', t: T0 + 6000, level: 'high' });
  assert.equal(currentOf(s).effort, 'high', '다음 메시지부터 high');
  a(20_000);
  assert.equal(currentOf(s).effort, 'low', '새 응답이 오면 그 응답의 것');
});
