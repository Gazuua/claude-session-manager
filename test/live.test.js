'use strict';
/* 떠 있는 세션에 명령 넣기 (SPEC 8.3 · 사용자 요청 2026-12-03 — 다시 띄우면 캐시가 식어 문맥 전체를 다시 읽는다)
 * 압축 · 모델 · effort · Ultracode · 자동 압축을 다시 띄우지 않고 그 탭에 친다 · 재시작 · 끄기 전에는 문맥이 크면 먼저 압축
 * 입력 · 끄기는 가짜 (test/kit.js calls.inputs · kills) — 래퍼 탭 하나 (래퍼 200 · claude 100) */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { sessionFile, writeJsonl, appendJsonl, transcriptPath, uuid, L } = require('./helpers.js');
const { makeMonitor } = require('./kit.js');
const { livePlan } = require('../src/engine/live.js');
const { daemonLine, ackState, typedState } = require('../src/engine/live-ack.js');
const { localOf, writeLocal } = require('../src/claude/local-settings.js');
const { classify } = require('../src/claude/transcript-lines.js');

const T0 = Date.parse('2026-12-03T04:02:00Z');
const WSTART = '134389000000000200';
const pstart = (pid) => `1343890000000${String(pid).padStart(5, '0')}`;
const AC = { enabled: true, window: 'auto', idle: 'on' };
const OPUS = { modelKey: 'opus', model: 'opus', effort: 'max', autocompact: AC, ultracode: false, live: 1 };
const FABLE = { modelKey: 'fable', model: 'fable', effort: null, autocompact: AC, ultracode: false, live: 1 };
const typed = (calls) => calls.inputs.map(([, o]) => (o.esc ? 'ESC' : o.text));
/** 명령 결과 줄 (2.1.335 — user 줄의 <local-command-stdout> · FINDINGS 10.69) */
const stdout = (ts, s) => ({ type: 'user', message: { role: 'user', content: `<local-command-stdout>${s}</local-command-stdout>` }, timestamp: new Date(ts).toISOString() });
const setModel = (ts, label) => stdout(ts, `Set model to \`${label}\` and saved as your default for new sessions`);
const setEffort = (ts, level) => stdout(ts, `Set effort level to ${level} (saved as your default for new sessions): x`);

/** 슬롯 a: 래퍼 탭 · launched 로 떠 있음 · 쉰 지 1시간 · 문맥 ctx */
function world(t, { ctx = 400_000, mode = 'opus', launched = OPUS, model = 'claude-opus-5-5', config = {} } = {}) {
  const cmdline = 'node C:\\csm\\bin\\tab.js --slot a';
  const procs = new Map([[200, { start: WSTART, name: 'node', ppid: 1, cmdline }]]);
  const w = makeMonitor(t, {
    slots: [{ id: 'a', title: 'a', dir: 'a' }],
    config: { dryRun: false, compactEnabled: true, restartGapSec: 0, liveInput: true, ...config },
    now: T0,
    state: { mode },
    ppid: (pid) => (procs.get(pid) || {}).ppid ?? 1,
    procQuery: async (pids) => new Map(pids.filter((p) => procs.has(p)).map((p) => [p, procs.get(p)])),
  });
  w.mon.sleepFn = async () => {}; // 명령 사이 쉼 (live.js)
  const sid = uuid();
  const cwd = path.join(w.ws, 'a');
  const file = transcriptPath(w.home, cwd, sid);
  writeJsonl(file, [L.assistant(T0 - 3600e3, model, { cc: 0, cr: ctx - 2 })]);
  w.state.slots.a = { wrapperPid: 200, wrapperStart: WSTART, sessionId: sid, launchedSpec: launched };
  const up = (pid) => {
    procs.set(pid, { start: pstart(pid), name: 'claude', ppid: 200 });
    sessionFile(w.home, { pid, sessionId: sid, cwd, status: 'idle', startedAt: w.getNow() - 3600e3, procStart: pstart(pid) });
    w.mon.report({ slot: 'a', event: 'claude-start', wrapperPid: 200, claudePid: pid });
  };
  const evs = () =>
    w.events
      .read({ limit: 50 })
      .reverse()
      .map((e) => [e.action, e.text || '']);
  const compacted = (pre = ctx, post = 40_000) => appendJsonl(file, [L.compact(w.getNow(), 'manual', pre, post)]);
  return { ...w, sid, file, cwd, up, evs, compacted, view: () => w.mon.viewById('a'), st: () => w.state.slots.a, advance: (ms) => w.setNow(w.getNow() + ms) };
}

test('지금 압축: 다시 띄우지 않고 그 탭에 /compact — 압축 중 표시 · 흔적이 오면 거둔다', async (t) => {
  const x = world(t);
  x.up(100);
  await x.mon.tick();
  assert.deepEqual(x.mon.requestRestart('a', { compact: true }).ok, true);
  await x.mon.tick();
  assert.deepEqual([typed(x.calls), x.calls.kills, x.calls.inputs[0][0]], [['/compact'], [], 200], '래퍼 탭의 콘솔에 (끄지 않는다)');
  await x.mon.tick(); // 화면 상태는 다음 점검에
  assert.deepEqual([x.view().compacting, typed(x.calls).length], [true, 1], '또 넣지 않는다');
  assert.equal(x.st().restartIntent, undefined, '다시 띄울 의도가 없다');
  x.compacted();
  await x.mon.tick();
  assert.equal(x.view().compacting, false);
  assert.deepEqual(x.evs().slice(-2), [
    ['압축', '문맥 400k'],
    ['압축', '400k → 40k'],
  ]);
});

test('Fable 복귀: 큰 문맥은 지금 모델로 /compact → 흔적 → /model fable · /effort — 끄지 않는다 · 이어서 진행 없음', async (t) => {
  const x = world(t);
  x.up(100);
  await x.mon.tick();
  x.mon.mode.returnToFable('auto-reset');
  await x.mon.tick();
  assert.deepEqual([typed(x.calls), x.st().preCompact.phase, x.view().pending], [['/compact'], 'running', true], '① 지금 모델(Opus)로 압축');
  x.compacted();
  await x.mon.tick();
  await x.mon.tick();
  assert.deepEqual(typed(x.calls), ['/compact', '/model fable', '/effort auto'], '② 모델 · effort (정하지 않음 = auto) — 확인 창의 Enter 는 창이 뜬 것을 보고서 (win/native/console.js)');
  await x.mon.tick();
  assert.deepEqual([x.st().launchedSpec.modelKey, x.view().pending, typed(x.calls).length], ['opus', false, 3], '③ 결과 줄 전 — 띄운 사양은 그대로 · 적용 대기도 아니다 (또 넣지 않는다)');
  appendJsonl(x.file, [setModel(x.getNow(), 'Fable 5.2')]); // /effort auto 는 결과 형식을 몰라 기다리지 않는다
  await x.mon.tick();
  assert.deepEqual([x.calls.kills, x.st().launchedSpec.modelKey, x.st().launchedSpec.live, x.view().pending], [[], 'fable', 1, false], '④ 결과 줄을 보고 적용');
  await x.mon.tick();
  assert.equal(x.st().preCompact, undefined, '전환이 끝나면 전환 전 압축 기록을 지운다');
  assert.match(x.evs().at(-1)[0], /^적용$/);
  assert.match(x.evs().at(-1)[1], /^Fable · /, '이어서 진행 메시지 없이');
});

test('Fable 한도로 멈춘 세션: 먼저 압축하지 않고 /model opus · /effort max · 끊긴 일은 이어서 진행 메시지로', async (t) => {
  const x = world(t, { mode: 'fable', launched: FABLE, model: 'claude-fable-5-2' });
  x.up(100);
  await x.mon.tick();
  appendJsonl(x.file, [L.fableLimitHit(x.getNow(), Math.round(T0 / 1000) + 3 * 86400)]); // 사흘 뒤 풀림
  x.advance(1000);
  await x.mon.tick();
  await x.mon.tick();
  const got = typed(x.calls);
  assert.deepEqual(got.slice(0, 2), ['/model opus', '/effort max']);
  assert.match(got[2] || '', /^세션 매니저가/, '설정(모두) · 멈춘 세션 → 이어서 진행');
  appendJsonl(x.file, [setModel(x.getNow(), 'Opus 5.5'), setEffort(x.getNow(), 'max')]);
  await x.mon.tick();
  assert.deepEqual([x.calls.kills, x.st().launchedSpec.modelKey], [[], 'opus']);
  assert.equal(x.view().stopped, null, '바꾼 뒤에는 Fable 한도로 멈춘 것으로 보지 않는다 (liveAt)');
});

test('설정 변경: effort · Ultracode · 자동 압축 → /effort · /effort ultracode · 폴더 설정 파일 (끄지 않는다)', async (t) => {
  const x = world(t);
  x.up(100);
  await x.mon.tick();
  fs.mkdirSync(path.join(x.cwd, '.claude'), { recursive: true });
  const local = path.join(x.cwd, '.claude', 'settings.local.json');
  fs.writeFileSync(local, JSON.stringify({ permissions: { allow: ['Bash(ls)'] } }));
  const r = x.mon.updateSlotSettings('a', { effort: 'high', ultracode: true, autocompact: { enabled: true, window: '500k', idle: 'off' } });
  assert.equal(r.ok, true);
  await x.mon.tick();
  await x.mon.tick();
  assert.deepEqual([typed(x.calls), x.calls.kills, x.view().pending], [['/effort high', '/effort ultracode'], [], false]);
  assert.deepEqual(JSON.parse(fs.readFileSync(local, 'utf8')), { permissions: { allow: ['Bash(ls)'] }, idleCompaction: false, env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '500000' } }, '사용자의 설정은 그대로');
  // 데몬이 넣은 /effort 의 결과(2.1.335 는 user 줄)는 「탭에서 바꿈」이 아니다 — 넣은 값과 같고 넣은 뒤 기한 안의 것
  appendJsonl(x.file, [setEffort(x.getNow() + 1000, 'high')]);
  x.advance(2000);
  await x.mon.tick();
  assert.deepEqual([x.view().manual, x.st().launchedSpec.effort, x.st().launchedSpec.ultracode], [false, 'high', true], '결과 줄을 보고 적용');
  assert.ok(!x.evs().some(([a]) => a === '탭에서 effort'));
  // 그 뒤 사람이 친 것은 그대로 「탭에서」
  x.advance(60_000);
  appendJsonl(x.file, [setEffort(x.getNow(), 'low')]);
  await x.mon.tick();
  assert.deepEqual([x.view().manual, x.evs().at(-1), x.view().actual.effort], [true, ['탭에서 effort', 'low'], 'low'], '대시보드의 지금 effort 도 탭에서 친 값');
  appendJsonl(x.file, [setModel(x.getNow() + 1000, 'Sonnet 5.5')]);
  x.advance(2000);
  await x.mon.tick();
  assert.deepEqual([x.view().actual.model, x.view().actual.family, x.evs().at(-1)], ['Sonnet 5.5', 'sonnet', ['탭에서 모델', 'Sonnet 5.5']], '모델도 (응답 전이라도)');
});

test('결과 줄이 기한까지 안 오면: 적용 확인 안 됨 (경고) → 이 세션에는 더 넣지 않고 다시 띄운다 · 기다리는 동안 또 넣지 않는다', async (t) => {
  // 확인 창이 늦게 떠 Enter 가 빈 입력으로 갔다 · 쳐 둔 글에 붙어 메시지로 갔다 — 키는 들어갔지만 먹었는지 모른다 (2026-12-04)
  const x = world(t);
  x.up(100);
  await x.mon.tick();
  x.mon.updateSlotSettings('a', { effort: 'high' });
  await x.mon.tick();
  assert.deepEqual(typed(x.calls), ['/effort high']);
  for (let i = 0; i < 3; i++) {
    x.advance(5000);
    await x.mon.tick();
  }
  assert.deepEqual([typed(x.calls).length, x.calls.kills, x.view().pending, x.st().launchedSpec.effort], [1, [], false, 'max'], '기다리는 동안: 또 넣지 않고 · 띄운 사양도 그대로');
  x.advance(10_000); // 넣은 뒤 25초
  await x.mon.tick();
  assert.ok(x.evs().some(([a, txt]) => a === '적용 확인 안 됨' && txt === 'effort · 다시 띄움'), JSON.stringify(x.evs().slice(-3)));
  assert.equal(x.st().liveApply, undefined);
  await x.mon.tick();
  assert.deepEqual([typed(x.calls).length, x.calls.kills], [1, [100]], '명령을 또 넣지 않고 다시 띄운다 (믿는 사양과 실제가 어긋난 채 두지 않는다)');
  assert.equal(x.st().restartIntent.reason, '적용 확인 안 됨');
});

test('넣은 값과 다른 결과 줄(사람이 그사이 탭에서 다른 값을 침)은 데몬 것이 아니다 — 「탭에서」 · 확인되지 않는다', async (t) => {
  const x = world(t);
  x.up(100);
  await x.mon.tick();
  x.mon.updateSlotSettings('a', { effort: 'high' });
  await x.mon.tick();
  appendJsonl(x.file, [setEffort(x.getNow() + 500, 'low')]);
  x.advance(1000);
  await x.mon.tick();
  assert.deepEqual([x.evs().at(-1), x.view().manual, x.st().launchedSpec.effort, !!x.st().liveApply], [['탭에서 effort', 'low'], true, 'max', true]);
});

test('결과 줄을 기다리는 동안 설정을 또 바꾸면: 기다렸다가 확인된 사양에서 이어 넣는다', async (t) => {
  const x = world(t);
  x.up(100);
  await x.mon.tick();
  x.mon.updateSlotSettings('a', { effort: 'high' });
  await x.mon.tick();
  x.mon.updateSlotSettings('a', { effort: 'medium' });
  await x.mon.tick();
  assert.deepEqual([typed(x.calls), x.view().pending], [['/effort high'], true], '앞 명령의 결과 줄 전에는 넣지 않는다');
  appendJsonl(x.file, [setEffort(x.getNow(), 'high')]);
  x.advance(1000);
  await x.mon.tick();
  await x.mon.tick();
  assert.deepEqual(typed(x.calls), ['/effort high', '/effort medium']);
  appendJsonl(x.file, [setEffort(x.getNow(), 'medium')]);
  x.advance(1000);
  await x.mon.tick();
  assert.deepEqual([x.st().launchedSpec.effort, x.view().pending, x.calls.kills], ['medium', false, []]);
  assert.deepEqual(x.evs().filter(([a]) => a === '적용').length, 2);
});

test('결과 줄을 기다리는 세션을 끄면 확인을 거둔다 — 꺼 둔 세션을 「확인 안 됨」으로 다시 띄우지 않는다', async (t) => {
  const x = world(t, { ctx: 100_000 });
  x.up(100);
  await x.mon.tick();
  x.mon.updateSlotSettings('a', { effort: 'high' });
  await x.mon.tick();
  assert.equal(!!x.st().liveApply, true);
  await x.mon.slotOff('a');
  assert.deepEqual([x.calls.kills, x.st().liveApply], [[100], undefined]);
  x.advance(60_000);
  await x.mon.tick();
  assert.ok(!x.evs().some(([a]) => a === '적용 확인 안 됨'));
});

test('live-ack: 넣은 값과 같고 · 넣은 뒤 · 기한 안이어야 데몬의 결과 줄 (모델은 계열로) · 확인은 기한 뒤에 온 줄도 받는다', () => {
  const at = T0;
  const st = { liveTyped: typedState(null, { model: 'opus', effort: 'max' }, at, at + 20_000) };
  assert.equal(daemonLine(st, { k: 'model', t: at + 1000, label: 'Opus 5.5' }), true);
  assert.equal(daemonLine(st, { k: 'model', t: at + 1000, label: 'Sonnet 5.5' }), false, '다른 모델');
  assert.equal(daemonLine(st, { k: 'model', t: at - 1, label: 'Opus 5.5' }), false, '넣기 전');
  assert.equal(daemonLine(st, { k: 'model', t: at + 30_000, label: 'Opus 5.5' }), false, '기한 뒤 — 사람이 같은 값을 친 것일 수 있다');
  assert.equal(daemonLine(st, { k: 'effort', t: at + 1000, level: 'max' }), true);
  assert.equal(daemonLine({}, { k: 'effort', t: at, level: 'max' }), false, '넣은 적 없음');
  // effort 만 다시 넣어도 모델의 기록은 남는다 (모델 결과 줄을 「탭에서」로 다시 보지 않게)
  const st2 = { liveTyped: typedState(st.liveTyped, { model: null, effort: 'high' }, at + 60_000, at + 80_000) };
  assert.equal(daemonLine(st2, { k: 'model', t: at + 1000, label: 'Opus 5.5' }), true);
  assert.equal(daemonLine(st2, { k: 'effort', t: at + 1000, level: 'max' }), true, '앞에 넣은 effort 의 줄도 데몬의 것이다 (작업 중에 친 것은 늦게 한꺼번에 적힌다 · 2026-12-31)');
  assert.equal(daemonLine(st2, { k: 'effort', t: at + 61_000, level: 'max' }), false, '다시 넣은 뒤의 옛 값은 사람이 친 것');
  assert.equal(ackState({ ...st2, liveApply: { at: at + 60_000, deadline: at + 80_000, need: { model: null, effort: 'high' } } }, { lastEffortCmd: { t: at + 1000, level: 'max' } }, at + 61_000), 'wait', '확인은 마지막에 넣은 값으로만');
  const la = { at, deadline: at + 20_000, need: { model: 'opus', effort: 'max' } };
  const sum = (mc, ec) => ({ lastModelCmd: mc, lastEffortCmd: ec });
  assert.equal(ackState({ ...st, liveApply: la }, sum(null, null), at + 5000), 'wait');
  assert.deepEqual(ackState({ ...st, liveApply: la }, sum({ t: at + 1000, label: 'Opus 5.5' }, null), at + 25_000), { missing: ['effort'] });
  assert.equal(ackState({ ...st, liveApply: la }, sum({ t: at + 1000, label: 'Opus 5.5' }, { t: at + 21_000, level: 'max' }), at + 25_000), 'ok', '늦게 적힌 줄도 확인으로 받는다');
  assert.equal(ackState(st, sum(null, null), at), null, '기다리는 것 없음');
});

test('이 방식 전에 띄운 세션(live 표시 없음)은 전처럼 다시 띄운다 — effort 환경 변수 · 자동 압축 옵션으로 떠 있어 명령이 안 먹는다', async (t) => {
  const x = world(t, { launched: { ...OPUS, live: undefined } });
  x.up(100);
  await x.mon.tick();
  x.mon.updateSlotSettings('a', { effort: 'high' });
  await x.mon.tick();
  assert.deepEqual([typed(x.calls), x.calls.kills], [[], [100]]);
});

test('재시작 단추: 문맥이 크면 먼저 /compact → 흔적 → 그때 끄고 다시 띄운다 · 작은 문맥은 바로', async (t) => {
  const x = world(t);
  x.up(100);
  await x.mon.tick();
  x.mon.requestRestart('a', {});
  await x.mon.tick();
  assert.deepEqual([typed(x.calls), x.calls.kills], [['/compact'], []]);
  assert.deepEqual(x.evs().at(-1), ['재시작 전 압축', '문맥 400k']);
  await x.mon.tick();
  assert.deepEqual(x.calls.kills, [], '압축이 끝나기를 기다린다');
  x.compacted();
  await x.mon.tick();
  assert.deepEqual([x.calls.kills, x.st().restartIntent.reason], [[100], '수동 재시작']);
  const y = world(t, { ctx: 100_000 });
  y.up(100);
  await y.mon.tick();
  y.mon.requestRestart('a', {});
  await y.mon.tick();
  assert.deepEqual([typed(y.calls), y.calls.kills], [[], [100]]);
});

test('끄기: 문맥이 크면 먼저 압축하고 끝나면 끈다 (꺼 둠은 바로) · 그사이 켜기를 누르면 끄기를 거둔다', async (t) => {
  const x = world(t);
  x.up(100);
  await x.mon.tick();
  const r = await x.mon.slotOff('a');
  assert.deepEqual([r.ok, r.compacting, typed(x.calls), x.calls.kills, x.mon.slots[0].parked], [true, true, ['/compact'], [], true]);
  await x.mon.tick();
  assert.deepEqual(x.calls.kills, []);
  x.compacted();
  await x.mon.tick();
  assert.deepEqual([x.calls.kills, x.st().offAfterCompact], [[100], undefined]);

  const y = world(t);
  y.up(100);
  await y.mon.tick();
  await y.mon.slotOff('a');
  assert.deepEqual(y.mon.slotOn('a'), { ok: true });
  assert.equal(!!y.mon.slots[0].parked, false);
  y.compacted();
  await y.mon.tick();
  assert.deepEqual(y.calls.kills, [], '켜기를 눌렀으니 끄지 않는다');
});

test('livePlan: 모델 → effort → Ultracode 순 · 모델을 바꾸면 effort 를 다시 · 옛 방식은 null · 자동 압축은 파일로', () => {
  const env = {};
  assert.equal(livePlan({ ...OPUS, live: undefined }, FABLE, env), null);
  assert.deepEqual(livePlan(OPUS, OPUS, env), { cmds: [], local: null, typed: { model: null, effort: null, ultra: null } });
  assert.deepEqual(livePlan(OPUS, FABLE, env).typed, { model: 'fable', effort: 'auto', ultra: null }, '넣는 값 (결과 줄로 확인 · live-ack.js)');
  assert.equal(livePlan(OPUS, { ...OPUS, ultracode: true }, env).typed.ultra, true, '넣은 Ultracode (탭에서 켠 것과 가른다)');
  assert.deepEqual(livePlan(OPUS, { ...FABLE, ultracode: true }, env).cmds.map((c) => c.text), ['/model fable', '/effort auto', '/effort ultracode']);
  assert.equal(livePlan(OPUS, FABLE, env).cmds[0].seen, 'Set model to Fable', '화면에서 볼 결과 글');
  assert.deepEqual(livePlan(OPUS, { ...OPUS, ultracode: true }, env).cmds.map((c) => c.text), ['/effort ultracode']);
  assert.deepEqual(livePlan({ ...OPUS, ultracode: true }, OPUS, env).cmds.map((c) => c.text), ['/effort ultracode off']);
  assert.deepEqual(livePlan(FABLE, FABLE, { CLAUDE_CODE_EFFORT_LEVEL: 'max' }).cmds, [], '정하지 않은 effort 는 환경 변수 값끼리 견준다');
  assert.deepEqual(livePlan(OPUS, { ...OPUS, autocompact: { enabled: false } }, env), { cmds: [], local: { autoCompactEnabled: false }, typed: { model: null, effort: null, ultra: null } });
});

test('폴더 설정 파일: 다루는 키만 고친다 · 기본값이면 지운다 · 고칠 것 없으면 만들지 않는다 · JSON 이 아니면 건드리지 않는다', (t) => {
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'csm-local-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, '.claude', 'settings.local.json');
  assert.deepEqual(writeLocal(dir, localOf(AC)), { changed: false });
  assert.equal(fs.existsSync(file), false, '기본값뿐이면 파일을 만들지 않는다');
  assert.deepEqual(writeLocal(dir, localOf({ enabled: true, window: '1m', idle: '100k' })), { changed: true });
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '1000000', CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS: '100000' } });
  fs.writeFileSync(file, JSON.stringify({ model: 'x', env: { FOO: '1', CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS: '100000' } }));
  assert.deepEqual(writeLocal(dir, localOf(AC)), { changed: true });
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { model: 'x', env: { FOO: '1' } });
  fs.writeFileSync(file, '{ 깨진');
  assert.throws(() => writeLocal(dir, { autoCompactEnabled: false }), { code: 'BAD_LOCAL' });
  assert.equal(fs.readFileSync(file, 'utf8'), '{ 깨진');
});

test('폴더 설정 파일: 바꿔 넣기 직전에 Claude Code 가 쓴 것(권한 등)을 덮지 않는다 — 다시 읽어 합친다 · 계속 바뀌면 쓰지 않는다', (t) => {
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'csm-local-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, '.claude', 'settings.local.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ permissions: { allow: ['Bash(ls)'] } }));
  let n = 0;
  const r = writeLocal(dir, { autoCompactEnabled: false }, {
    beforeSwap: () => {
      // 데몬이 읽은 뒤 · 바꿔 넣기 전에 Claude Code 가 권한을 저장했다 (한 번만)
      if (n++ === 0) fs.writeFileSync(file, JSON.stringify({ permissions: { allow: ['Bash(ls)', 'Bash(git status)'] } }));
    },
  });
  assert.deepEqual(r, { changed: true });
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { permissions: { allow: ['Bash(ls)', 'Bash(git status)'] }, autoCompactEnabled: false }, '그새 저장된 권한이 남는다');
  assert.equal(n, 2, '한 번 버리고 다시 합쳤다');
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ['settings.local.json'], '버린 임시 파일이 남지 않는다');
  let k = 0;
  assert.throws(() => writeLocal(dir, { idleCompaction: false }, { beforeSwap: () => fs.writeFileSync(file, JSON.stringify({ v: k++ })) }), { code: 'BUSY_LOCAL' });
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { v: 2 }, '계속 바뀌면 쓰지 않는다 (남이 쓴 마지막 것 그대로)');
});

test('기록: 2.1.335 의 /model · /effort 결과(user 줄)도 읽는다', () => {
  const ts = new Date(T0).toISOString();
  const u = (s) => ({ type: 'user', message: { role: 'user', content: `<local-command-stdout>${s}</local-command-stdout>` }, timestamp: ts });
  assert.deepEqual(classify(u('Set model to `Haiku 5.5` and saved as your default for new sessions')), { k: 'model', t: T0, label: 'Haiku 5.5' });
  assert.deepEqual(classify(u('Set effort level to medium (saved as your default for new sessions): Balanced')), { k: 'effort', t: T0, level: 'medium' });
  // /effort ultracode [off] 의 결과: 그 세션에 켜고 끈 것 (2026-12-05 — 탭에서 친 것도 화면에 바로 · SPEC 6.7)
  assert.deepEqual(classify(u('Ultracode on (this session only): deeper work. Effort stays medium.')), { k: 'ultra', t: T0, on: true });
  assert.deepEqual(classify(u('Ultracode off. Effort stays high.')), { k: 'ultra', t: T0, on: false });
  assert.equal(classify(u('Ultracode is not available here')), null);
});

/* ───── 전체 리뷰 2026-12-22: 압축을 기다리는 사이 · 넣다가 실패 · 엇갈린 요청 ───── */

/** 세션 목록의 상태를 바꾼다 (busy · idle · shell) */
const setStatus = (x, pid, status, extra = {}) => sessionFile(x.home, { pid, sessionId: x.sid, cwd: x.cwd, status, startedAt: x.getNow() - 3600e3, procStart: pstart(pid), extra: { statusUpdatedAt: x.getNow(), ...extra } });

test('재시작 전 압축이 끝났는데 그새 새 일을 시작했으면 끊지 않는다 — 쉬면 그때 다시 띄운다', async (t) => {
  const x = world(t);
  x.up(100);
  await x.mon.tick();
  await x.mon.restartAll({}); // 쉬는 세션이라 바로 · 문맥이 커서 먼저 압축
  await x.mon.tick();
  assert.deepEqual([typed(x.calls), x.calls.kills], [['/compact'], []]);
  x.advance(120_000);
  x.compacted();
  setStatus(x, 100, 'busy'); // 압축하는 동안 사용자가 친 글을 이어서 하고 있다
  await x.mon.tick();
  assert.deepEqual(x.calls.kills, [], '작업 중인 세션을 끊지 않는다');
  x.advance(60_000);
  setStatus(x, 100, 'idle');
  x.advance(4000);
  await x.mon.tick();
  assert.deepEqual(x.calls.kills, [100], '쉬면 다시 띄운다 (45초를 더 기다리지 않는다)');
});

test('끄기 전 압축이 끝났는데 그새 새 일을 시작했으면 쉴 때 끈다', async (t) => {
  const x = world(t);
  x.up(100);
  await x.mon.tick();
  await x.mon.slotOff('a');
  x.advance(120_000);
  x.compacted();
  setStatus(x, 100, 'busy');
  await x.mon.tick();
  assert.deepEqual([x.calls.kills, !!x.st().offAfterCompact], [[], true]);
  setStatus(x, 100, 'idle');
  x.advance(4000);
  await x.mon.tick();
  assert.deepEqual([x.calls.kills, x.st().offAfterCompact], [[100], undefined]);
});

test('끄기 전 압축 뒤에 끌 대상 확인이 잠깐 실패해도 끄기가 사라지지 않는다 · 계속 안 되면 알리고 꺼 둠을 푼다', async (t) => {
  let fail = false;
  const x = world(t);
  const q = x.mon.procQuery;
  x.mon.procQuery = async (...a) => {
    if (fail) throw new Error('busy');
    return q(...a);
  };
  x.up(100);
  await x.mon.tick();
  await x.mon.slotOff('a');
  x.compacted();
  fail = true;
  await x.mon.tick();
  assert.deepEqual([x.calls.kills, x.mon.slots[0].parked], [[], true]);
  fail = false;
  x.advance(4000);
  await x.mon.tick();
  assert.deepEqual([x.calls.kills, x.mon.slots[0].parked], [[100], true], '다음에 다시 해서 끈다');

  const y = world(t);
  y.up(100);
  await y.mon.tick();
  await y.mon.slotOff('a');
  y.compacted();
  y.mon.procQuery = async () => {
    throw new Error('busy');
  };
  for (let i = 0; i < 8; i++) {
    y.advance(4000);
    await y.mon.tick();
  }
  assert.deepEqual([y.calls.kills, !!y.mon.slots[0].parked, y.st().offAfterCompact], [[], false, undefined], '떠 있는 세션을 꺼 둠으로 두지 않는다');
  assert.equal(y.evs().filter(([a]) => a === '끄기 안 됨').length, 1);
});

test('끄기 전 압축 중에 claude 가 스스로 끝났고 다시 켰으면 — 새로 뜬 세션을 끄지 않는다', async (t) => {
  const x = world(t);
  x.up(100);
  await x.mon.tick();
  await x.mon.slotOff('a');
  x.mon.report({ slot: 'a', event: 'claude-exit', wrapperPid: 200, code: 0, ms: 3600e3 });
  fs.rmSync(path.join(x.home, 'sessions', '100.json'));
  await x.mon.tick();
  assert.equal(x.st().compactWatch ?? null, null, '끝난 claude 의 압축은 기다리지 않는다');
  x.mon.slotOn('a');
  await x.mon.tick();
  x.up(101);
  x.advance(6 * 60_000);
  await x.mon.tick();
  await x.mon.tick();
  assert.deepEqual([x.calls.kills, !!x.mon.slots[0].parked], [[], false]);
});

test('적용을 넣다가 계속 실패하면 — 같은 경고를 점검마다 쌓지 않고 · 몇 번 뒤에는 다시 띄워 맞춘다', async (t) => {
  const x = world(t);
  x.up(100);
  await x.mon.tick();
  x.mon.sendCommandFn = async () => {
    throw Object.assign(new Error('input'), { code: 'attach 5' });
  };
  x.mon.updateSlotSettings('a', { effort: 'high' });
  for (let i = 0; i < 12; i++) {
    x.advance(5000);
    await x.mon.tick();
  }
  assert.equal(x.evs().filter(([a]) => a === '적용 실패').length, 1);
  assert.deepEqual(x.calls.kills, [100], '넣을 수 없는 탭이면 다시 띄운다 (점검마다 끝없이 치지 않는다)');
});

test('백그라운드 셸만 도는 세션에 「지금」 적용: Esc 도 이어서 진행도 보내지 않는다 (끊긴 일이 없다)', async (t) => {
  const x = world(t);
  x.state.resumeOnRestart = 'cut';
  x.up(100);
  setStatus(x, 100, 'shell');
  await x.mon.tick();
  assert.equal(x.view().status, 'shell');
  x.mon.updateSlotSettings('a', { effort: 'high', apply: 'now' });
  await x.mon.tick();
  assert.deepEqual(typed(x.calls), ['/effort high']);
});

test('쉴 때 재시작을 눌러 둔 세션의 설정을 바꿔도 재시작은 남는다 · 「지금」 적용이면 재시작도 지금', async (t) => {
  const x = world(t, { ctx: 100_000 });
  x.up(100);
  setStatus(x, 100, 'busy');
  await x.mon.tick();
  x.mon.requestRestart('a', {});
  x.mon.updateSlotSettings('a', { effort: 'high' });
  await x.mon.tick();
  assert.deepEqual([x.calls.kills, (x.mon.restarter.pendingOf('a') || {}).restart], [[], true]);
  x.mon.updateSlotSettings('a', { effort: 'low', apply: 'now' });
  await x.mon.tick();
  assert.deepEqual([x.calls.kills, typed(x.calls)], [[100], []], '다시 띄우면 바꾼 설정으로 뜬다');
});

test('다시 띄우는 사이에 껐으면 2분 뒤 「다시 시도」로 꺼 둔 세션을 띄우지 않는다', async (t) => {
  const x = world(t, { ctx: 100_000 });
  x.up(100);
  await x.mon.tick();
  let off;
  const kill = x.mon.killFn;
  const slow = async (pid) => {
    if (!off) off = x.mon.slotOff('a'); // 끄는 순간에 사용자가 끄기를 눌렀다
    await off;
    return kill(pid);
  };
  x.mon.killFn = kill;
  x.mon.restarter.kill = slow;
  x.mon.requestRestart('a', { now: true });
  await x.mon.tick();
  fs.rmSync(path.join(x.home, 'sessions', '100.json'));
  x.mon.report({ slot: 'a', event: 'claude-exit', wrapperPid: 200, code: 1, ms: 3600e3 });
  assert.equal(x.mon.slots[0].parked, true);
  x.advance(3 * 60_000);
  await x.mon.tick();
  await x.mon.tick();
  assert.deepEqual([x.st().restartIntent, x.evs().filter(([a]) => a === '다시 시도').length], [undefined, 0]);
});

test('적용을 넣은 직후 세션이 끝났으면 「적용 확인 안 됨」으로 알리지 않는다', async (t) => {
  const x = world(t);
  x.up(100);
  await x.mon.tick();
  x.mon.updateSlotSettings('a', { effort: 'high' });
  await x.mon.tick();
  assert.ok(x.st().liveApply);
  x.mon.report({ slot: 'a', event: 'claude-exit', wrapperPid: 200, code: 0, ms: 3600e3 });
  fs.rmSync(path.join(x.home, 'sessions', '100.json'));
  x.advance(30_000);
  await x.mon.tick();
  assert.deepEqual([x.st().liveApply, x.evs().filter(([a]) => a === '적용 확인 안 됨').length], [undefined, 0]);
});
