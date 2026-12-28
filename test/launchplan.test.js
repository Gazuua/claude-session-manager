'use strict';
/* 띄울 계획 (SPEC 6.4 · 10 · FINDINGS 10.11): 세션 지정 규칙 · 의도 · 재부팅 후 이어서 진행 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { buildConfig } = require('../src/config.js');
const { planFor, sessionFor } = require('../src/claude/launchplan.js');
const { latestSession } = require('../src/claude/projects.js');
const { initialState } = require('../src/engine/state.js');
const { tmp, fakeHome, writeJsonl, uuid, L } = require('./helpers.js');

function setup(t) {
  const home = fakeHome(t);
  const ws = tmp(t, 'csm-ws-');
  fs.mkdirSync(path.join(ws, 'a'));
  const cfg = buildConfig({ workspace: ws, claudeHome: home, defaultSlots: [{ id: 'a', title: 'a', dir: 'a' }] });
  const slots = [{ id: 'a', title: 'a', dir: 'a', order: 1, protected: false, model: 'auto', effort: 'auto', autocompact: { enabled: true, window: 'auto' } }];
  const cwd = path.join(ws, 'a');
  const transcript = (sid, entry = 'cli', mtime = Date.now()) => {
    const f = path.join(home, 'projects', 'p-a', `${sid}.jsonl`);
    writeJsonl(f, [L.owner(), { ...L.user(mtime, cwd, sid), entrypoint: entry }]);
    fs.utimesSync(f, mtime / 1000, mtime / 1000);
  };
  return { cfg, slots, home, cwd, transcript };
}

test('세션 지정: 아는 ID + 기록 있음 → --resume · 기록 없음 → 같은 ID 로 --session-id', (t) => {
  const { cfg, slots, transcript } = setup(t);
  const sid = uuid();
  assert.deepEqual(sessionFor(cfg, slots[0], { sessionId: sid }), { newId: sid }, '메시지가 없던 대화를 --resume 하면 claude 가 바로 끝난다');
  transcript(sid);
  assert.deepEqual(sessionFor(cfg, slots[0], { sessionId: sid }), { resumeId: sid });
});

test('세션 지정: 모르면 가장 최근 대화 (대화형 먼저) · 없으면 새 ID — --continue 는 쓰지 않는다', (t) => {
  const { cfg, slots, transcript, home, cwd } = setup(t);
  const fresh = sessionFor(cfg, slots[0], {});
  assert.ok(fresh.newId && !fresh.resumeId && !fresh.continueLast);
  const old = uuid();
  const sdk = uuid();
  transcript(old, 'cli', Date.now() - 3600e3);
  transcript(sdk, 'sdk-cli', Date.now()); // 더 최근이지만 print 모드
  assert.deepEqual(sessionFor(cfg, slots[0], {}), { resumeId: old });
  assert.equal(latestSession(home, cwd).entrypoint, 'cli');
  const newer = uuid();
  transcript(newer, 'cli', Date.now() + 1000);
  assert.deepEqual(sessionFor(cfg, slots[0], {}), { resumeId: newer });
});

test('세션 지정: 옮긴 폴더 — 기록 폴더 이름은 새 경로인데 앞부분 cwd 는 옛 경로인 대화를 잇는다 · 이름이 겹치는 옆 폴더의 것은 아니다 (FINDINGS 10.80)', (t) => {
  const { projectName, hasConversation } = require('../src/claude/projects.js');
  const home = fakeHome(t);
  const ws = tmp(t, 'csm-ws-');
  const put = (dir, cwd, mtime = Date.now()) => {
    const sid = uuid();
    const f = path.join(home, 'projects', projectName(dir), `${sid}.jsonl`);
    writeJsonl(f, [L.owner(), L.user(mtime, cwd, sid)]);
    fs.utimesSync(f, mtime / 1000, mtime / 1000);
    return sid;
  };
  const app = path.join(ws, 'my_app');
  const sid = put(app, 'C:\\old\\space\\my_app');
  assert.equal(latestSession(home, app).sessionId, sid);
  assert.equal(hasConversation(home, path.join(ws, 'my-app')), false, '같은 기록 폴더를 쓰는 옆 폴더 (my_app 에서 온 기록)');
  assert.equal(hasConversation(home, 'C:\\old\\space\\my_app'), true, '옛 경로로 물으면 전처럼 cwd 로');
  // 폴더 이름까지 바꾼 것
  const renamed = put(path.join(ws, 'fresh'), 'C:\\old\\space\\before');
  assert.equal(latestSession(home, path.join(ws, 'fresh')).sessionId, renamed);
  // 옮긴 뒤 새로 한 대화가 더 최근이면 그것
  const later = put(app, app, Date.now() + 5000);
  assert.equal(latestSession(home, app).sessionId, later);
});

test('세션 지정: 기록 폴더를 같이 쓰는 다른 폴더(my_app · my-app)의 대화는 잇지 않는다 — 파일마다 cwd 를 본다 (2026-12-02 리뷰)', (t) => {
  const home = fakeHome(t);
  const ws = tmp(t, 'csm-ws-');
  const shared = path.join(home, 'projects', 'C--w-my-app'); // Claude Code 는 _ 도 - 로 바꾼다
  const put = (cwd, entry, mtime) => {
    const sid = uuid();
    const f = path.join(shared, `${sid}.jsonl`);
    writeJsonl(f, [L.owner(), { ...L.user(mtime, cwd, sid), entrypoint: entry }]);
    fs.utimesSync(f, mtime / 1000, mtime / 1000);
    return sid;
  };
  const under = path.join(ws, 'my_app');
  const dash = path.join(ws, 'my-app');
  const mine = put(under, 'cli', Date.now() - 3600e3);
  const theirs = put(dash, 'cli', Date.now()); // 더 최근
  for (let i = 0; i < 4; i++) put(dash, 'sdk-cli', Date.now() - 7200e3 - i); // 폴더 앞 파일 몇 개로 폴더 전체를 정하지 않는다
  assert.equal(latestSession(home, under).sessionId, mine);
  assert.equal(latestSession(home, dash).sessionId, theirs);
  assert.equal(latestSession(home, path.join(ws, 'my.app')), null, '이름이 겹쳐도 대화가 없는 폴더');
  const { hasConversation } = require('../src/claude/projects.js');
  assert.deepEqual([hasConversation(home, under), hasConversation(home, dash), hasConversation(home, path.join(ws, 'my.app'))], [true, true, false]);
  const cfg = buildConfig({ workspace: ws, claudeHome: home, defaultSlots: [{ id: 'u', title: 'u', dir: 'my_app' }] });
  assert.deepEqual(sessionFor(cfg, { id: 'u', dir: 'my_app' }, {}), { resumeId: mine });
});

test('세션 지정: print 모드 대화뿐이면 그것 (대화형이 없을 때만)', (t) => {
  const { cfg, slots, transcript } = setup(t);
  const sdk = uuid();
  transcript(sdk, 'sdk-cli');
  assert.deepEqual(sessionFor(cfg, slots[0], {}), { resumeId: sdk });
});

test('계획: 종료 의도 > 재시작 의도 > (끝남 → 기다림) > 실행', (t) => {
  const { cfg, slots, transcript } = setup(t);
  const st = initialState();
  const sid = uuid();
  transcript(sid);
  st.slots.a = { sessionId: sid, stopIntent: { requestedAt: 1 }, restartIntent: { reason: '수동 재시작', firstInput: 'resume', sessionId: sid, requestedAt: 2 } };
  assert.equal(planFor({ cfg, slots, state: st, slotId: 'a', phase: 'exit' }).action, 'stop');
  const p = planFor({ cfg, slots, state: st, slotId: 'a', phase: 'exit' });
  assert.equal(p.action, 'run');
  assert.deepEqual(p.args.slice(0, 2), ['--resume', sid]);
  assert.match(p.args.at(-1), /수동 재시작/);
  assert.equal(planFor({ cfg, slots, state: st, slotId: 'a', phase: 'exit' }).action, 'prompt', '의도가 없으면 사용자가 끝낸 것');
  assert.equal(planFor({ cfg, slots, state: st, slotId: 'zzz', phase: 'start' }).action, 'detach');
});

test('계획: 꺼 둔 세션(SPEC 12.4)에 남은 재시작 의도는 쓰지 않고 거둔다 — 사람이 그 탭에서 친 것만 띄운다 (메시지 없이 · 코드 리뷰 2026-12-02)', (t) => {
  const { cfg, slots, transcript } = setup(t);
  const sid = uuid();
  transcript(sid);
  const parked = [{ ...slots[0], parked: true }];
  const st = initialState();
  const intent = () => ({ reason: '모델 전환(Fable → Opus)', firstInput: 'resume', sessionId: sid, requestedAt: 5 });
  st.slots.a = { sessionId: sid, restartIntent: intent() };
  assert.equal(planFor({ cfg, slots: parked, state: st, slotId: 'a', phase: 'poll' }).action, 'prompt', '「세션 종료됨」에서 묻는 래퍼');
  assert.equal(st.slots.a.restartIntent, undefined);
  st.slots.a.restartIntent = intent();
  const p = planFor({ cfg, slots: parked, state: st, slotId: 'a', phase: 'manual' });
  assert.deepEqual([p.action, p.firstInput, p.reason, st.slots.a.restartIntent], ['run', null, null, undefined]);
  // 래퍼 혼자일 때 (데몬 없음): 지우지 않고 한 번 본 것으로
  st.slots.a.restartIntent = intent();
  const used = new Set();
  assert.equal(planFor({ cfg, slots: parked, state: st, slotId: 'a', phase: 'exit', consume: false, usedIntents: used }).action, 'prompt');
  assert.deepEqual([used.has(5), !!st.slots.a.restartIntent], [true, true]);
});

test('재부팅 후 이어서 진행: 기동 때 띄운 것 · 설정이 켜져 있을 때만 · 새 대화에는 안 보냄 (SPEC 9)', (t) => {
  const { cfg, slots, transcript } = setup(t);
  const sid = uuid();
  transcript(sid);
  const st = initialState();
  st.slots.a = { sessionId: sid, launchReason: 'boot' };
  assert.equal(planFor({ cfg, slots, state: st, slotId: 'a', phase: 'start' }).firstInput, null, '꺼져 있으면 보내지 않음');
  st.resumePromptOnBoot = true;
  st.slots.a.launchReason = 'boot';
  const p = planFor({ cfg, slots, state: st, slotId: 'a', phase: 'start' });
  assert.equal(p.firstInput, 'resume');
  assert.match(p.args.at(-1), /PC 재부팅/);
  assert.equal(st.slots.a.launchReason, undefined, '한 번 쓰면 지운다');
  st.slots.a = { launchReason: 'boot' }; // 대화가 없는 새 슬롯 — sessionId 모름 → 그래도 기록은 있음(위에서 만든 것)
  const st2 = initialState();
  st2.resumePromptOnBoot = true;
  st2.slots.a = { sessionId: uuid(), launchReason: 'boot' }; // 기록 없는 ID → 새로 시작
  assert.equal(planFor({ cfg, slots, state: st2, slotId: 'a', phase: 'start' }).firstInput, null, '새 대화에는 보내지 않는다');
});

test('effort: 환경 변수로 넘기지 않고 --effort 로만 — 정한 값 · 없으면 사용자 환경 변수 (탭 · 데몬이 넣은 /effort 가 먹게 · FINDINGS 10.69)', (t) => {
  const { cfg, slots } = setup(t);
  const st = initialState();
  const effortArg = (p) => (p.args.includes('--effort') ? p.args[p.args.indexOf('--effort') + 1] : null);
  st.mode = 'opus';
  const p = planFor({ cfg, slots, state: st, slotId: 'a', phase: 'start' });
  assert.deepEqual([p.env, effortArg(p)], [{}, 'max'], '자동 + Opus = max · 환경 변수는 없음');
  st.mode = 'fable';
  assert.equal(effortArg(planFor({ cfg, slots, state: st, slotId: 'a', phase: 'start' })), null, '자동 + Fable · 사용자 환경 변수 없음 = 넘기지 않음 (모델 기본)');
  process.env.CLAUDE_CODE_EFFORT_LEVEL = 'max';
  t.after(() => delete process.env.CLAUDE_CODE_EFFORT_LEVEL);
  const pe = planFor({ cfg, slots, state: st, slotId: 'a', phase: 'start' });
  assert.deepEqual([pe.env, effortArg(pe)], [{}, 'max'], '사용자 환경 변수의 값을 옵션으로 (이 PC 는 max — 전과 같은 effort)');
  const low = [{ ...slots[0], effort: 'low' }];
  assert.equal(effortArg(planFor({ cfg, slots: low, state: st, slotId: 'a', phase: 'start' })), 'low', '정한 값이 앞선다');
  assert.equal(pe.spec.live, 1, '명령을 넣을 수 있게 띄운 표시 (SPEC 8.3)');
});

test('전환 전 압축: 의도에 keepSpec 이 있으면 띄울 때 쓴 실행 사양 그대로 (목표가 바뀌었어도) · 없거나 모르면 지금 목표 (SPEC 8.2)', (t) => {
  const { cfg, slots, transcript } = setup(t);
  const sid = uuid();
  transcript(sid);
  const state = initialState();
  state.mode = 'fable'; // 목표는 Fable — 띄운 것은 Opus
  const opus = { modelKey: 'opus', model: 'opus', effort: 'max', autocompact: { enabled: true, window: 'auto' } };
  state.slots.a = { sessionId: sid, launchedSpec: opus, restartIntent: { reason: '전환 전 압축', firstInput: 'compact', keepSpec: true, sessionId: sid, requestedAt: 1 } };
  const p = planFor({ cfg, slots, state, slotId: 'a', phase: 'exit' });
  assert.equal(p.spec.modelKey, 'opus');
  assert.deepEqual(p.args.slice(-9), ['--resume', sid, '--model', 'opus', '--effort', 'max', '--settings', '{"enableWorkflows":true}', '/compact']);
  assert.deepEqual(p.env, {});
  assert.equal(state.slots.a.restartIntent, undefined, '의도는 한 번 쓰면 지운다');

  state.slots.a.restartIntent = { reason: '모델 전환(Opus → Fable)', firstInput: 'resume', sessionId: sid, requestedAt: 2 };
  assert.equal(planFor({ cfg, slots, state, slotId: 'a', phase: 'exit' }).spec.modelKey, 'fable', 'keepSpec 이 없으면 지금 목표');

  state.slots.a = { sessionId: sid, restartIntent: { reason: '전환 전 압축', firstInput: 'compact', keepSpec: true, sessionId: sid, requestedAt: 3 } };
  assert.equal(planFor({ cfg, slots, state, slotId: 'a', phase: 'exit' }).spec.modelKey, 'fable', '띄운 사양을 모르면 지금 목표');
});
