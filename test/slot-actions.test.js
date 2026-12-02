'use strict';
/* 대시보드 슬롯 동작 (engine/slot-actions.js · SPEC 6.5 · 8 · 11 · 12): 설정 · 재시작 요청 · 빼기 · 폴더 추가 · 빠진 세션 띄우기
 * 끄기 · 띄우기는 가짜 (test/kit.js) — 무엇을 끄려 했는지 · 무엇을 띄우려 했는지를 본다 · 워크스페이스는 실제 임시 폴더 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { readJson } = require('../src/lib/store.js');
const { sessionFile, tmp, uuid, writeJsonl, transcriptPath, L } = require('./helpers.js');
const { makeMonitor } = require('./kit.js');

const CS = '134389000000000100'; // claude 100 의 실제 시작 시각
const WSTART = '134389000000000200'; // 래퍼 200

/** 워크스페이스(실제 폴더 a · b · p · new-proj · tools · my proj) + 슬롯 a(래퍼 탭 · claude 100) · b(탭 없음) · p(보호 · 탭 없음) */
function world(t, { dryRun = false, status = 'idle', config = {} } = {}) {
  const ws = tmp(t, 'csm-ws-');
  for (const d of ['a', 'b', 'p', 'new-proj', 'tools', 'my proj']) fs.mkdirSync(path.join(ws, d));
  const procs = new Map([
    [100, { start: CS, name: 'claude', ppid: 200 }],
    [200, { start: WSTART, name: 'node', ppid: 1 }],
  ]);
  const w = makeMonitor(t, {
    slots: [
      { id: 'a', title: 'a', dir: 'a' },
      { id: 'b', title: 'b', dir: 'b' },
      { id: 'p', title: 'p', dir: 'p', protected: true },
    ],
    config: { workspace: ws, dryRun, ...config },
    state: { slots: { a: { wrapperPid: 200, wrapperStart: WSTART, claudePid: 100 } } },
    ppid: (pid) => (procs.get(pid) || {}).ppid ?? 1,
    procQuery: async (pids) => new Map(pids.filter((p) => procs.has(p)).map((p) => [p, procs.get(p)])),
  });
  sessionFile(w.home, { pid: 100, sessionId: uuid(), cwd: path.join(ws, 'a'), status, procStart: CS });
  return { ...w, ws, procs };
}
const saved = (w) => readJson(path.join(w.cfg.dataDir, 'slots.json'), { slots: [] }).slots;
const evs = (w) =>
  w.events
    .read({ limit: 50 })
    .reverse()
    .map((e) => [e.action, e.slot || null, e.text || '']);

test('설정: 바꾸면 적용 대기 이유 · 언제 · 로그 · slots.json · 안 바뀌면 그대로', async (t) => {
  const w = world(t);
  await w.mon.tick();
  assert.deepEqual(w.mon.updateSlotSettings('a', { model: 'auto', effort: 'auto' }), { ok: true, changed: false });
  assert.deepEqual(w.mon.updateSlotSettings('zz', { model: 'opus' }), { ok: false, status: 404, error: 'slot' });
  assert.deepEqual(w.mon.updateSlotSettings('a', { model: 'opus', effort: 'high', autocompact: { enabled: false, window: 'auto' } }), { ok: true, changed: true });
  assert.equal(w.state.slots.a.pendingReason, '설정 변경(모델 Opus · effort high · 자동 압축 꺼짐)');
  assert.equal(w.state.slots.a.applyWhen, 'idle');
  assert.equal(w.state.slots.a.applyBy, 'user', '사용자가 바꾼 것 — 횟수 제한에서 뺀다');
  const a = saved(w).find((s) => s.id === 'a');
  assert.deepEqual([a.model, a.effort, a.autocompact.enabled], ['opus', 'high', false], 'slots.json 에 저장');
  assert.equal(w.mon.slots.find((s) => s.id === 'a').model, 'opus');
  assert.deepEqual(evs(w).at(-1), ['설정', 'a', '모델 Opus · effort high · 자동 압축 꺼짐 · 쉴 때']);
  let kicked = 0;
  w.mon.kick = () => kicked++;
  w.mon.updateSlotSettings('a', { model: 'sonnet', apply: 'now' });
  assert.deepEqual([w.state.slots.a.applyWhen, kicked], ['now', 1], '지금 적용은 다음 점검을 당긴다');
  w.mon.updateSlotSettings('a', { model: 'opus' });
  assert.deepEqual([w.state.slots.a.applyWhen, kicked], ['idle', 2], '쉴 때 적용도 — 이미 충분히 쉰 세션은 바로 다시 뜬다');
});

test('재시작 · 지금 압축 요청: 래퍼 탭만 · 사용자가 누른 것으로 큐에 (쉴 때 · 지금)', async (t) => {
  const w = world(t);
  sessionFile(w.home, { pid: 101, sessionId: uuid(), cwd: path.join(w.ws, 'b'), status: 'idle' }); // b = 래퍼 없이 뜬 기존 탭
  await w.mon.tick();
  assert.equal(w.mon.viewById('a').wrapper, true, '시험 준비: a 는 래퍼 탭');
  assert.equal(w.mon.requestRestart('a', { now: true }).when, 'now');
  const job = () => w.mon.restarter.pendingOf('a');
  assert.deepEqual([job().reason, job().bySetting, job().when, job().user], ['수동 재시작', true, 'now', true], '이어서 진행 메시지는 설정대로 (SPEC 9)');
  w.mon.requestRestart('a', { compact: true });
  assert.deepEqual([job().reason, job().firstInput, job().when], ['압축', 'compact', 'idle'], '같은 슬롯은 새 요청으로 바뀐다');
  assert.deepEqual(w.mon.requestRestart('b'), { ok: false, status: 409, error: 'legacy' }, '기존 탭은 교체로');
  assert.deepEqual(w.mon.requestRestart('p'), { ok: false, status: 409, error: 'no-tab' });
  assert.deepEqual(w.mon.requestRestart('zz'), { ok: false, status: 404, error: 'slot' });
});

test('쉬는 줄 알고 연 확인 창 (idleSeen · webcode#0): 다시 보고 그새 일을 시작했으면 재시작 · 압축 · 끄기를 하지 않는다 (409 busy) · 쉬면 그대로', async (t) => {
  const w = world(t);
  await w.mon.tick();
  const setStatus = (status) => {
    const f = path.join(w.home, 'sessions', '100.json');
    fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), status }));
  };
  setStatus('busy'); // 마지막 점검은 쉼 — 그사이 일을 시작했다
  const busy = { ok: false, status: 409, error: 'busy' };
  assert.deepEqual(await w.mon.requestRestart('a', { now: true, idleSeen: true }), busy);
  assert.deepEqual(await w.mon.requestRestart('a', { now: true, compact: true, idleSeen: true }), busy);
  assert.deepEqual(await w.mon.slotOff('a', { idleSeen: true }), busy);
  assert.deepEqual(await w.mon.slotsOff({ idleSeen: true }), busy, '전체 끄기도 (그새 일을 시작한 대상이 하나라도 있으면 아무것도 끄지 않는다)');
  assert.deepEqual([w.mon.restarter.pendingOf('a'), w.calls.kills, !!w.mon.slots.find((s) => s.id === 'a').parked], [null, [], false], '아무것도 하지 않았다');
  assert.equal(w.mon.requestRestart('a', { now: true }).ok, true, 'idleSeen 없이 (작업 중인 줄 알고 연 창) 는 그대로');
  w.mon.restarter.drop('a');
  setStatus('idle');
  const r = await w.mon.requestRestart('a', { now: true, idleSeen: true });
  assert.deepEqual([r.ok, r.when, w.mon.restarter.pendingOf('a').reason], [true, 'now', '수동 재시작']);
  w.mon.restarter.drop('a');
  assert.deepEqual(await w.mon.slotOff('a', { idleSeen: true }), { ok: true, stopped: true });
  assert.deepEqual(w.calls.kills, [100]);
});

test('빼기 · 목록에서만: slots.json 에서 빠지고 상태를 비운다 · 폴더는 그대로 · 보호 슬롯은 못 뺀다', async (t) => {
  const w = world(t);
  await w.mon.tick();
  assert.deepEqual(await w.mon.removeSlot('p'), { ok: false, status: 403, error: 'protected' });
  assert.deepEqual(await w.mon.removeSlot('zz'), { ok: false, status: 404, error: 'slot' });
  assert.deepEqual(await w.mon.removeSlot('a'), { ok: true, stopped: false });
  assert.deepEqual(saved(w).map((s) => s.id), ['b', 'p']);
  assert.deepEqual(w.state.slots.a, {});
  assert.ok(fs.existsSync(path.join(w.ws, 'a')), '폴더는 어떤 경우에도 지우지 않는다');
  assert.deepEqual(w.calls.kills, []);
  assert.deepEqual(evs(w).at(-1), ['빼기', 'a', '목록에서만']);
});

test('빼기 · 세션도 종료: 대상 확인 뒤 그 claude 만 끈다 · 종료 의도를 남긴다 · 작업 중이면 · 확인이 안 되면 안 함', async (t) => {
  const busy = world(t, { status: 'busy' });
  await busy.mon.tick();
  assert.deepEqual(await busy.mon.removeSlot('a', { stopSession: true }), { ok: false, status: 409, error: 'busy' });

  const bad = world(t);
  bad.procs.set(100, { start: '134389000000000999', name: 'claude', ppid: 200 }); // pid 가 다른 프로세스로 재사용됨
  await bad.mon.tick();
  assert.deepEqual(await bad.mon.removeSlot('a', { stopSession: true }), { ok: false, status: 409, error: '시작 시각 다름' });
  assert.deepEqual([bad.calls.kills, bad.state.slots.a.stopIntent], [[], undefined], '끄지 않고 종료 의도도 거둔다');
  assert.ok(bad.mon.slots.some((s) => s.id === 'a'), '목록에 그대로');

  const w = world(t);
  await w.mon.tick();
  assert.deepEqual(await w.mon.removeSlot('a', { stopSession: true }), { ok: true, stopped: true });
  assert.deepEqual(w.calls.kills, [100]);
  assert.deepEqual(Object.keys(w.state.slots.a), ['stopIntent'], '래퍼가 묻다가 받을 종료 의도만 남긴다');
  assert.deepEqual(evs(w).at(-1), ['빼기', 'a', '세션도 종료']);
});

test('빼기 · 세션도 종료 (dry-run): 끄지 않고 의도도 쓰지 않는다', async (t) => {
  const w = world(t, { dryRun: true });
  await w.mon.tick();
  assert.deepEqual(await w.mon.removeSlot('a', { stopSession: true }), { ok: true, stopped: false });
  assert.deepEqual(w.calls.kills, []);
  assert.deepEqual(w.state.slots.a, {});
  assert.deepEqual(evs(w).at(-1), ['빼기', 'a', '세션도 종료 · dry-run']);
});

test('폴더 추가: 후보 폴더만 · 이름 검사 · id 는 폴더 이름에서 · 위치 · 바로 띄우기', async (t) => {
  const w = world(t);
  await w.mon.tick();
  assert.equal((await w.mon.addSlot({ dir: 'nope' })).error, 'dir', '없는 폴더');
  assert.equal((await w.mon.addSlot({ dir: 'a' })).error, 'dir', '이미 관리 중');
  assert.equal((await w.mon.addSlot({ dir: '..' })).error, 'dir');
  assert.equal((await w.mon.addSlot({ dir: 'new-proj', title: 'bad name' })).error, 'title');
  assert.equal((await w.mon.addSlot({ dir: 'my proj' })).error, 'title', '이름을 안 주면 폴더 이름 — 띄어쓰기는 탭 이름이 못 된다');
  assert.equal((await w.mon.addSlot({ dir: 'new-proj', title: 'A' })).error, 'title-taken', '대소문자 무시');
  assert.equal((await w.mon.addSlot({ dir: 'new-proj', model: 'haiku' })).error, 'value');
  assert.deepEqual(w.calls.launches, [], '거절된 것은 띄우지 않는다');

  assert.deepEqual(await w.mon.addSlot({ dir: 'new-proj', position: 1 }), { ok: true, id: 'new-proj', launched: true });
  assert.deepEqual(
    w.mon.slots.map((s) => [s.id, s.order]),
    [
      ['new-proj', 1],
      ['a', 2],
      ['b', 3],
      ['p', 4],
    ],
  );
  assert.deepEqual(saved(w).map((s) => s.id), ['new-proj', 'a', 'b', 'p']);
  assert.deepEqual(w.calls.launches, [['new-proj']]);
  assert.equal(w.state.slots['new-proj'].launchReason, 'add');
  assert.deepEqual(await w.mon.addSlot({ dir: 'my proj', title: 'my_proj', launchNow: false }), { ok: true, id: 'my_proj', launched: false }, 'id 는 폴더 이름의 글자만');
  assert.deepEqual([saved(w).find((s) => s.id === 'my_proj').parked, saved(w).find((s) => s.id === 'new-proj').parked], [true, undefined], '바로 띄우지 않고 넣으면 꺼 둔 세션 (SPEC 12.4)');
  assert.deepEqual(
    evs(w).filter((e) => e[0] === '추가'),
    [
      ['추가', 'new-proj', 'new-proj · 1번째'],
      ['추가', 'my_proj', 'my proj · 5번째 · 꺼 둠'],
    ],
  );
});

test('폴더 추가 · 새 대화: 지난 대화가 있어도 잇지 않고 새 ID 로 (--session-id) · 끄면 지난 대화를 잇는다 · 이미 떠 있으면 그대로', async (t) => {
  const w = world(t);
  const old = {};
  for (const d of ['new-proj', 'tools']) {
    old[d] = uuid();
    const cwd = path.join(w.ws, d);
    writeJsonl(transcriptPath(w.home, cwd, old[d]), [L.user(Date.now() - 3600e3, cwd, old[d])]);
  }
  assert.equal(w.mon.hasConversation('new-proj'), true, '추가 창에 「새 대화」를 보일 폴더');
  assert.equal(w.mon.hasConversation('my proj'), false);
  await w.mon.tick();

  assert.deepEqual(await w.mon.addSlot({ dir: 'new-proj', newConversation: true }), { ok: true, id: 'new-proj', launched: true });
  const sid = w.state.slots['new-proj'].sessionId;
  assert.ok(sid && sid !== old['new-proj']);
  const p = await w.mon.plan({ slot: 'new-proj', phase: 'start' });
  assert.equal(p.action, 'run');
  assert.equal(p.sessionId, sid);
  assert.ok(p.args.includes('--session-id') && !p.args.includes('--resume') && !p.args.includes(old['new-proj']), '지난 대화를 잇지 않는다');
  assert.equal(p.firstInput, null, '새 대화에는 첫 메시지를 보내지 않는다 (SPEC 9)');

  await w.mon.addSlot({ dir: 'tools' });
  const q = await w.mon.plan({ slot: 'tools', phase: 'start' });
  assert.equal(q.sessionId, old.tools, '기본은 그 폴더의 지난 대화를 잇는다');
  assert.ok(q.args.includes('--resume'));

  sessionFile(w.home, { pid: process.pid, sessionId: uuid(), cwd: path.join(w.ws, 'my proj'), status: 'idle' }); // 살아 있는 pid (이 시험)
  assert.deepEqual(await w.mon.addSlot({ dir: 'my proj', title: 'my_proj', newConversation: true }), { ok: true, id: 'my_proj', launched: false });
  assert.equal((w.state.slots.my_proj || {}).sessionId, undefined, '떠 있는 claude 를 그대로 본다 (새 ID 를 박지 않는다)');
  assert.deepEqual(
    evs(w).filter((e) => e[0] === '추가'),
    [
      ['추가', 'new-proj', 'new-proj · 4번째 · 새 대화'],
      ['추가', 'tools', 'tools · 5번째'],
      ['추가', 'my_proj', 'my proj · 6번째'],
    ],
  );
});

test('폴더 추가: 그 폴더에 이미 claude 가 떠 있으면 띄우지 않는다 · 가득 차면 안 됨 · dry-run 은 띄우지 않음', async (t) => {
  const w = world(t);
  sessionFile(w.home, { pid: process.pid, sessionId: uuid(), cwd: path.join(w.ws, 'tools'), status: 'idle' }); // 살아 있는 pid (이 시험)
  assert.deepEqual(await w.mon.addSlot({ dir: 'tools' }), { ok: true, id: 'tools', launched: false });
  assert.deepEqual(w.calls.launches, []);
  assert.deepEqual(evs(w).at(-1), ['띄우기 안 함', 'tools', '이미 떠 있음']);

  const full = world(t, { config: { maxSlots: 3 } });
  assert.deepEqual(await full.mon.addSlot({ dir: 'new-proj' }), { ok: false, status: 409, error: 'max' });

  const dry = world(t, { dryRun: true });
  assert.deepEqual(await dry.mon.addSlot({ dir: 'new-proj' }), { ok: true, id: 'new-proj', launched: false });
  assert.equal((dry.state.slots['new-proj'] || {}).launchReason, undefined);
  assert.deepEqual(evs(dry).at(-1), ['띄우기', 'new-proj', 'dry-run']);
});

test('빠진 세션 띄우기: 탭이 없는 슬롯만 · 실제면 이유를 적어 둔다 · dry-run 은 띄울 것만 알린다', async (t) => {
  const w = world(t);
  await w.mon.tick();
  assert.deepEqual(await w.mon.launchMissing('boot'), { launched: ['b', 'p'] });
  assert.deepEqual(w.calls.launches, [['b', 'p']], '탭이 있는 a 는 다시 띄우지 않는다');
  assert.deepEqual([w.state.slots.b.launchReason, w.state.slots.p.launchReason], ['boot', 'boot']);

  // 꺼 둔 세션(parked)도 탭 자리는 연다 — 탭이 claude 없이 기다린다 (SPEC 12.4 · 탭 순서 2026-11-26)
  const off = world(t);
  off.mon.slots = off.mon.slots.map((s) => (s.id === 'b' ? { ...s, parked: true } : s));
  await off.mon.tick();
  assert.equal(off.mon.snap.missing, 2);
  assert.deepEqual(await off.mon.launchMissing('boot'), { launched: ['b', 'p'] });

  const dry = world(t, { dryRun: true });
  await dry.mon.tick();
  assert.deepEqual(await dry.mon.launchMissing(), { launched: [], dryRun: true, would: ['b', 'p'] });
  assert.equal((dry.state.slots.b || {}).launchReason, undefined);
  assert.deepEqual(evs(dry).at(-1), ['띄우기', null, 'dry-run · b p']);
});

test('새 폴더 (SPEC 12.5): 이름만 받아 워크스페이스 바로 아래에 만들고 넣는다 · 언제나 새 대화 · 틀린 값은 만들기 전에 거절', async (t) => {
  const w = world(t);
  await w.mon.tick();
  const before = fs.readdirSync(w.ws).sort();
  for (const bad of ['..', 'C:x', '.hidden', 'has space', '-lead', '', 'CON', 'a/../b', 'tools/.git']) assert.equal((await w.mon.addSlot({ dir: bad, create: true })).error, 'name', bad);
  assert.equal((await w.mon.addSlot({ dir: 'nope/fresh', create: true })).error, 'parent', '위 폴더가 없으면 만들지 않는다 (한 단계만)');
  assert.deepEqual(await w.mon.addSlot({ dir: 'TOOLS', create: true }), { ok: false, status: 409, error: 'exists' }, '이미 있는 폴더 (대소문자 무시) — 그것은 고르기로 넣는다');
  assert.deepEqual(await w.mon.addSlot({ dir: 'fresh', title: 'A', create: true }), { ok: false, status: 409, error: 'title-taken' });
  assert.equal((await w.mon.addSlot({ dir: 'fresh', model: 'haiku', create: true })).error, 'value');
  assert.deepEqual([fs.readdirSync(w.ws).sort(), w.calls.launches], [before, []], '거절된 것은 폴더도 만들지 않는다');

  // 같은 이름의 옛 폴더에서 한 대화가 남아 있어도 잇지 않는다
  const cwd = path.join(w.ws, 'fresh');
  const old = uuid();
  writeJsonl(transcriptPath(w.home, cwd, old), [L.user(Date.now() - 3600e3, cwd, old)]);
  assert.deepEqual(await w.mon.addSlot({ dir: 'fresh', create: true, position: 2 }), { ok: true, id: 'fresh', launched: true });
  assert.ok(fs.statSync(cwd).isDirectory());
  assert.deepEqual(fs.readdirSync(cwd), [], '빈 폴더');
  assert.deepEqual(w.mon.slots.map((s) => s.id), ['a', 'fresh', 'b', 'p']);
  assert.deepEqual(w.calls.launches, [['fresh']]);
  const p = await w.mon.plan({ slot: 'fresh', phase: 'start' });
  assert.ok(p.args.includes('--session-id') && !p.args.includes('--resume') && !p.args.includes(old), '새 대화');
  assert.equal(p.cwd, cwd);
  assert.deepEqual(await w.mon.addSlot({ dir: 'later', create: true, launchNow: false }), { ok: true, id: 'later', launched: false });
  assert.deepEqual([fs.existsSync(path.join(w.ws, 'later')), saved(w).find((s) => s.id === 'later').parked], [true, true], '바로 띄우지 않으면 꺼 둔 세션');
  assert.deepEqual(
    evs(w).filter((e) => e[0] === '추가'),
    [
      ['추가', 'fresh', 'fresh · 2번째 · 새 폴더'],
      ['추가', 'later', 'later · 5번째 · 새 폴더 · 꺼 둠'],
    ],
  );

  const full = world(t, { config: { maxSlots: 3 } });
  assert.deepEqual(await full.mon.addSlot({ dir: 'fresh', create: true }), { ok: false, status: 409, error: 'max' });
  const dry = world(t, { dryRun: true });
  assert.deepEqual(await dry.mon.addSlot({ dir: 'fresh', create: true }), { ok: false, status: 409, error: 'dry-run' });
  assert.deepEqual([fs.existsSync(path.join(full.ws, 'fresh')), fs.existsSync(path.join(dry.ws, 'fresh'))], [false, false], '가득 찼거나 dry-run 이면 만들지 않는다');
});

test('⑩ 새 폴더: 관리 중인 슬롯의 폴더 이름이면 (그 폴더가 지워져 있어도) 만들지 않는다 — 거절되고 폴더만 남지 않게 (코드 리뷰 2026-11-26)', async (t) => {
  const w = world(t);
  await w.mon.tick();
  fs.rmSync(path.join(w.ws, 'b'), { recursive: true });
  assert.deepEqual(await w.mon.addSlot({ dir: 'B', title: 'b2', create: true }), { ok: false, status: 409, error: 'exists' });
  assert.equal(fs.existsSync(path.join(w.ws, 'b')) || fs.existsSync(path.join(w.ws, 'B')), false);
});

test('여러 단계 폴더 (SPEC 12.1 · 2026-11-26): 하위 폴더도 넣는다 · 저장은 / · 탭 이름은 마지막 마디 (겹치면 「위-마지막」) · 띄울 때 그 폴더 · 새 폴더도 그 안에', async (t) => {
  const w = world(t);
  for (const d of ['tools/app', 'new-proj/app', 'new-proj/app/deep', 'new-proj/.git', 'new-proj/node_modules']) fs.mkdirSync(path.join(w.ws, d), { recursive: true });
  await w.mon.tick();
  assert.deepEqual(await w.mon.addSlot({ dir: 'tools\\app', launchNow: false }), { ok: true, id: 'tools_app', launched: false }, '\\ 로 와도 / 로 저장');
  assert.deepEqual(saved(w).find((s) => s.id === 'tools_app').dir, 'tools/app');
  assert.equal(saved(w).find((s) => s.id === 'tools_app').title, 'app', '탭 이름 = 마지막 마디');
  assert.deepEqual(await w.mon.addSlot({ dir: 'new-proj/app', launchNow: false }), { ok: true, id: 'new-proj_app', launched: false });
  assert.equal(saved(w).find((s) => s.id === 'new-proj_app').title, 'new-proj-app', '마지막 마디가 겹치면 위 마디를 붙인다');
  assert.equal((await w.mon.addSlot({ dir: 'tools/app' })).error, 'dir', '이미 관리 중');
  for (const bad of ['new-proj/.git', 'new-proj/node_modules', '../x', 'new-proj/missing']) assert.equal((await w.mon.addSlot({ dir: bad })).error, 'dir', bad);
  // 띄울 때 그 폴더에서 (실행 계획 cwd)
  const p = await w.mon.plan({ slot: 'tools_app', phase: 'manual' });
  assert.equal(p.cwd, path.join(w.ws, 'tools', 'app'));
  // 새 폴더도 하위에 (마지막 마디만 새로)
  assert.deepEqual(await w.mon.addSlot({ dir: 'new-proj/app/svc', create: true, launchNow: false }), { ok: true, id: 'new-proj_app_svc', launched: false });
  assert.ok(fs.statSync(path.join(w.ws, 'new-proj', 'app', 'svc')).isDirectory());
  assert.equal(saved(w).find((s) => s.id === 'new-proj_app_svc').title, 'svc');
});

test('여러 단계 폴더: 중간에 링크 · 정션이 끼면 넣지 않는다 (밖으로 나가거나 다른 폴더를 가리킬 수 있다)', async (t) => {
  const w = world(t);
  const outside = tmp(t, 'csm-out-');
  fs.mkdirSync(path.join(outside, 'inner'));
  fs.mkdirSync(path.join(w.ws, 'tools', 'real'), { recursive: true });
  fs.symlinkSync(outside, path.join(w.ws, 'tools', 'link-out'), 'junction');
  fs.symlinkSync(path.join(w.ws, 'tools', 'real'), path.join(w.ws, 'tools', 'link-in'), 'junction');
  await w.mon.tick();
  for (const bad of ['tools/link-out', 'tools/link-out/inner', 'tools/link-in']) assert.equal((await w.mon.addSlot({ dir: bad })).error, 'dir', bad);
  assert.equal((await w.mon.addSlot({ dir: 'tools/link-out/new1', create: true })).error, 'parent', '정션 안에는 새 폴더도 안 만든다');
  assert.equal(fs.existsSync(path.join(outside, 'new1')), false);
  assert.equal((await w.mon.addSlot({ dir: 'tools/real', launchNow: false })).ok, true);
});

test('순서 (SPEC 12.6): 모든 슬롯을 새 차례로 · slots.json · 화면 번호 · 로그 · 같으면 그대로 · 빠지거나 겹치거나 모르는 id 는 거절 · 탭은 옮기지 않는다', async (t) => {
  const w = world(t);
  await w.mon.tick();
  assert.deepEqual(w.mon.reorderSlots(['p', 'a', 'b']), { ok: true, changed: true });
  assert.deepEqual(saved(w).map((s) => [s.id, s.order]), [['p', 1], ['a', 2], ['b', 3]]);
  assert.deepEqual(w.mon.slots.map((s) => s.id), ['p', 'a', 'b']);
  assert.deepEqual(evs(w).filter((e) => e[0] === '순서'), [['순서', null, 'p a b']]);
  await w.mon.tick();
  assert.deepEqual(w.mon.snap.slots.map((v) => [v.id, v.order]), [['p', 1], ['a', 2], ['b', 3]], '화면 번호');
  assert.equal(saved(w)[1].model, 'auto', '다른 값은 그대로');
  assert.deepEqual(w.mon.reorderSlots(['p', 'a', 'b']), { ok: true, changed: false });
  for (const bad of [['p', 'a'], ['p', 'a', 'a'], ['p', 'a', 'x'], ['p', 'a', 'b', 'x'], 'p,a,b', null]) assert.equal(w.mon.reorderSlots(bad).error, 'order', JSON.stringify(bad));
  assert.equal(evs(w).filter((e) => e[0] === '순서').length, 1);
  assert.deepEqual(w.calls.launches, [], '탭을 띄우지 않는다');
  assert.deepEqual(w.calls.kills, [], '아무것도 끄지 않는다');
});
