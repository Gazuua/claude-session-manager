'use strict';
/* 탭에서 친 명령이 화면에 바로 (사용자 요청 2026-12-04 · SPEC 14.5 · 6.7)
 *   「세션에서 자체로 입력한 명령(model, effort 등)도 대시보드에 실시간 반영」 · 「자동 새로고침 주기를 더 짧게 · 설정할 수 있게」
 *   - 화면이 상태를 읽을 때 마지막 점검이 오래됐으면 지금 점검한다 (monitor.freshen) — 화면이 보는 동안은 화면의 읽기 주기마다 새 값
 *   - 탭에서 친 /model · /effort · /effort ultracode 는 다음 응답을 기다리지 않고 그 값으로 보인다 (기록의 명령 결과 줄)
 *   - 화면의 읽기 주기는 설정 › 화면 › 화면 갱신 (1 · 2 · 3 · 5초 · 기본 2초 · 이 기기에만) — 읽는 흐름은 test/web-flow.test.js */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { sessionFile, uuid, writeJsonl, appendJsonl, transcriptPath, L, iso } = require('./helpers.js');
const { makeMonitor } = require('./kit.js');
const { makeApi } = require('../src/server/api.js');
const { buildConfig } = require('../src/config.js');
const { slotView } = require('../src/engine/views.js');

const T0 = Date.parse('2026-12-05T05:00:00Z');
const start = (pid) => `1344091000000${String(pid).padStart(5, '0')}`;
const SPEC = { modelKey: 'fable', model: 'fable', effort: null, autocompact: { enabled: true, window: 'auto' }, live: 1 };
/** 탭에서 친 명령의 결과 줄 (Claude Code 2.1.335 ~ : user 줄의 <local-command-stdout>) */
const out = (ts, text) => ({ type: 'user', message: { role: 'user', content: `<local-command-stdout>${text}</local-command-stdout>` }, timestamp: iso(ts) });

/** a = 래퍼(200) 아래 claude(100) · 한 번 주고받은 대화 (Fable · effort max) */
function world(t, over = {}) {
  const w = makeMonitor(t, { slots: [{ id: 'a', title: 'a', dir: 'a' }], config: { dryRun: false, idleDebounceSec: 0 }, now: T0, ppid: (pid) => (pid === 100 ? 200 : 1), ...over });
  const sid = uuid();
  const cwd = path.join(w.ws, 'a');
  w.state.slots.a = { wrapperPid: 200, wrapperStart: start(200), claudePid: 100, claudeStartedAt: T0 - 3600e3, sessionId: sid, launchedSpec: SPEC };
  sessionFile(w.home, { pid: 100, sessionId: sid, cwd, status: 'idle', startedAt: T0 - 3600e3, procStart: start(100) });
  const file = transcriptPath(w.home, cwd, sid);
  writeJsonl(file, [L.user(T0 - 120e3, cwd, sid), L.assistant(T0 - 60e3, 'claude-fable-5-2', { effort: 'max' })]);
  return { ...w, file, view: () => w.mon.viewById('a') };
}

test('읽을 때 새 값 (monitor.freshen): 마지막 점검이 1초쯤 넘었으면 지금 점검한다 · 방금 했으면 안 한다 · 돌고 있는 점검은 기다리지 않는다', async (t) => {
  const w = world(t);
  let ticks = 0;
  const run = w.mon.runTick.bind(w.mon);
  w.mon.runTick = () => (ticks++, run());
  await w.mon.freshen();
  assert.equal(ticks, 0, '아직 점검한 적이 없으면(기동 중) 하지 않는다');
  await w.mon.tick();
  assert.equal(ticks, 1);
  w.setNow(T0 + 500);
  await w.mon.freshen();
  assert.equal(ticks, 1, '0.5초 전에 점검했다');
  w.setNow(T0 + 2000);
  await w.mon.freshen();
  assert.equal(ticks, 2, '2초가 지났다 → 점검하고 답한다');
  // 점검이 길어지면(프로세스 조회 · 0.8초쯤) 가진 것으로 답한다 — 그 점검은 끝까지 돈다
  let release;
  w.mon.runTick = () => (ticks++, new Promise((r) => (release = r)));
  w.setNow(T0 + 5000);
  const t0 = Date.now();
  await w.mon.freshen(900, 40);
  assert.ok(Date.now() - t0 < 1000, '기다리는 시간까지만');
  assert.equal(ticks, 3);
  // 돌고 있는 점검이 있으면(재시작 · 명령 넣기는 몇 초 걸린다) 새로 돌리지도 기다리지도 않는다
  w.setNow(T0 + 9000);
  await w.mon.freshen(900, 5000);
  assert.equal(ticks, 3);
  release(w.mon.snap);
  await w.mon.ticking;
});

test('상태 API 는 읽을 때 freshen 을 거친다 — 그 점검의 값이 실린다 · 기동 중(첫 점검 전)은 503', async () => {
  let n = 0;
  const monitor = { snap: null, freshen: async () => (n++, (monitor.snap.now = 42)) };
  const api = makeApi({ monitor, cfg: buildConfig({ dryRun: true }) });
  assert.equal((await api.get['/api/status']({ who: { via: 'local' } })).status, 503);
  assert.equal(n, 0);
  monitor.snap = { slots: [], now: 1 };
  assert.equal((await api.get['/api/status']({ who: { via: 'local' } })).now, 42);
  assert.equal(n, 1);
});

test('탭에서 친 /model · /effort: 다음 응답을 기다리지 않고 그 값으로 보인다 · 태그 「탭에서 바꿈」 · 로그 한 줄씩', async (t) => {
  const w = world(t);
  await w.mon.tick();
  assert.deepEqual([w.view().actual.model, w.view().actual.effort, w.view().manual], ['Fable 5.2', 'max', false]);
  // 탭에서 /model opus → 화면이 2초 뒤 읽는다 (그사이 점검 주기는 안 찼다)
  appendJsonl(w.file, [out(T0 + 1000, 'Set model to `Opus 5.5` and saved as your default for new sessions')]);
  w.setNow(T0 + 2000);
  await w.mon.freshen();
  assert.deepEqual([w.view().actual.model, w.view().actual.family, w.view().manual], ['Opus 5.5', 'opus', true]);
  appendJsonl(w.file, [out(T0 + 3000, 'Set effort level to high (this session only): Comprehensive')]);
  w.setNow(T0 + 4000);
  await w.mon.freshen();
  assert.equal(w.view().actual.effort, 'high');
  const log = w.events.read({ limit: 5 }).map((e) => `${e.action} ${e.text}`);
  assert.ok(log.includes('탭에서 모델 Opus 5.5') && log.includes('탭에서 effort high'), log.join(' / '));
});

test('탭에서 켜고 끈 Ultracode (/effort ultracode · SPEC 6.7): 지금 값(ucNow)에 바로 — 띄울 때 넘긴 것과 달라도 · 로그 · 「탭에서 바꿈」', async (t) => {
  const w = world(t);
  await w.mon.tick();
  assert.deepEqual([w.view().ucNow, w.view().ultracode], [false, false]);
  appendJsonl(w.file, [out(T0 + 1000, 'Ultracode on (this session only): parallel deep work. Effort stays max.')]);
  w.setNow(T0 + 2000);
  await w.mon.freshen();
  assert.deepEqual([w.view().ucNow, w.view().manual, w.view().ultracode], [true, true, false], '슬롯 설정은 그대로 · 지금 값만 켜짐');
  appendJsonl(w.file, [out(T0 + 3000, 'Ultracode off. Effort stays max.')]);
  w.setNow(T0 + 4000);
  await w.mon.freshen();
  assert.equal(w.view().ucNow, false);
  assert.deepEqual(
    w.events.read({ limit: 5 }).filter((e) => e.action === '탭에서 Ultracode').map((e) => e.text).reverse(),
    ['켬', '끔'],
  );
});

test('지금 값(ucNow)의 규칙: 이번에 띄우기 전에 친 것은 아니다 · 데몬이 띄울 때 넘긴 것이 기본 · 꺼진 세션은 null · 데몬이 넣은 것은 「탭에서」가 아니다', async (t) => {
  const cfg = buildConfig({ workspace: 'C:\\w', dryRun: true });
  const slot = { id: 'a', title: 'a', dir: 'a', order: 1, model: 'auto', effort: 'auto', autocompact: { enabled: true, window: 'auto' }, ultracode: true };
  const ent = { pid: 100, sessionId: uuid(), status: 'idle', startedAt: 1000 };
  const view = (summary, ls = { ...SPEC, ultracode: true }) => slotView({ slot, ent, live: { alive: true, verified: true, ppid: 200 }, wrapperAlive: true, st: { wrapperPid: 200, claudePid: 100, claudeStartedAt: 1000, launchedSpec: ls }, summary, mode: 'fable', cfg });
  assert.equal(view(null).ucNow, true, '띄울 때 켰다');
  assert.equal(view({ lastUltraCmd: { t: 500, on: false } }).ucNow, true, '띄우기 전의 것은 옛 세션 것');
  assert.equal(view({ lastUltraCmd: { t: 2000, on: false } }).ucNow, false, '띄운 뒤 탭에서 껐다');
  assert.equal(view({ lastUltraCmd: { t: 2000, on: true } }, SPEC).ucNow, true);
  assert.equal(slotView({ slot, mode: 'fable', cfg }).ucNow, null);
  // 데몬이 넣은 /effort ultracode (명령 넣기 · SPEC 8.3) 는 로그에 「탭에서」로 남기지 않는다
  const w = world(t);
  await w.mon.tick();
  w.state.slots.a.liveTyped = { ultra: { on: true, at: T0, until: T0 + 20_000 } }; // 데몬이 넣은 값 (live-ack.js)
  appendJsonl(w.file, [out(T0 + 1000, 'Ultracode on (this session only)')]);
  w.setNow(T0 + 2000);
  await w.mon.tick();
  assert.equal(w.view().ucNow, true);
  assert.equal(w.view().manual, false);
  assert.ok(!w.events.read({ limit: 5 }).some((e) => e.action === '탭에서 Ultracode'));
});

test('화면: 화면 갱신 주기는 설정 › 화면의 한 줄 (1 · 2 · 3 · 5초 · 기본 2초 · 이 기기에만) · 0.25초마다 때가 됐는지 본다 · Ultracode 표시는 서버가 본 지금 값', () => {
  const WEB = path.join(__dirname, '..', 'web', 'js');
  const read = (p) => fs.readFileSync(path.join(WEB, p), 'utf8');
  const st = read('state.js');
  assert.match(st, /export const POLL_EVERY = \[1, 2, 3, 5\];/);
  assert.match(st, /const POLL_DEFAULT = 2;/);
  assert.match(st, /return POLL_EVERY\.includes\(n\) \? n : POLL_DEFAULT;/, '저장된 값이 없거나 이상하면 2초');
  assert.match(st, /localStorage\.setItem\('csm\.pollEvery'/);
  assert.match(read('main.js'), /setInterval\(pollTick, POLL_TICK\);/);
  assert.match(read('api.js'), /if \(net\.inflight \|\| Date\.now\(\) - net\.pollAt < ui\.pollEvery \* 1000 - 80\) return;/);
  const s = read('screens/settings.js');
  assert.match(s, /\['화면 갱신', `<span class="set-v">\$\{seg\(poll, ui\.pollEvery, \(k\) => `data-act="poll-every" data-v="\$\{k\}"`\)\}<\/span>`\]/);
  assert.ok(s.indexOf("['화면 갱신'") < s.indexOf("['자원 갱신'"), '테마 · 화면 갱신 · 자원 갱신 차례');
  assert.match(read('events.js'), /'poll-every': \(el\) => \{\s+setPollEvery\(Number\(el\.dataset\.v\)\);/);
  assert.match(read('screens/slot.js'), /export const ucOn = \(v\) => \(v\.running \? \(typeof v\.ucNow === 'boolean' \? v\.ucNow : /);
});
