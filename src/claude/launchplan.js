'use strict';
/* 띄울 계획 (SPEC 6.4 · 8 · 10): 래퍼가 「무엇을 실행할지」 물으면 정한다.
 * 데몬이 정하고, 데몬이 없으면 래퍼가 같은 규칙으로 직접 정한다 (그때는 의도를 쓰지 않고 읽기만)
 *   phase: start(래퍼가 막 뜸) · exit(claude 가 끝남) · manual(사용자가 Enter)
 *   결과: run(실행) · prompt(「세션 종료됨」에서 기다림) · stop(래퍼도 끝냄 → 탭 닫힘) · detach(관리 끝 · 일반 탭처럼) */
const crypto = require('node:crypto');
const { LIVE, computeSpec, buildArgs, launchEnv, resumePrompt, newSessionId } = require('./launchspec.js');
const { localOf } = require('./local-settings.js');
const { findTranscript, latestSession, resolveSession } = require('./projects.js');
const { slotPath } = require('../slots.js');

/** 세션 지정 (SPEC 6.4 · FINDINGS 10.11)
 *  - 아는 ID 에 기록이 있으면 --resume <id>
 *  - 아는 ID 인데 기록이 없으면(메시지를 한 번도 안 주고받음) 같은 ID 로 --session-id — 이때 --resume 하면 claude 가 바로 끝난다
 *  - 모르면 그 폴더의 가장 최근 대화를 찾아 --resume (--continue 는 쓰지 않는다)
 *  - 대화가 없으면 새 ID 로 --session-id
 *  - 아는 대화가 백그라운드로 넘어가(/bg · ←) 거기서 일이 더 진행됐으면 넘어간 쪽을 잇는다 (projects.js resolveSession · FINDINGS 10.70)
 *    — 원래 ID 로 이으면 갈라지기 전의 옛 대화가 떴다 (사용자 신고 2026-12-04 「--continue 가 아니라 새 세션으로 시작」) */
function sessionFor(cfg, slot, st) {
  if (st && st.sessionId) {
    const id = resolveSession(cfg.claudeHome, st.sessionId);
    return findTranscript(cfg.claudeHome, id) ? { resumeId: id } : { newId: st.sessionId };
  }
  const last = latestSession(cfg.claudeHome, slotPath(cfg, slot));
  if (last) return { resumeId: last.sessionId };
  return { newId: newSessionId() };
}

/** 이어 갈 대화가 「아무도 이름을 안 붙인」 것인가: 데몬이 그 대화가 떠 있을 때 본 값 (state.slots[id].nameSource = derived · wrappers.js)
 *  본 적 없는 대화 · 다른 대화면 아니다 (사용자가 붙인 이름일 수 있다) */
const unnamedOf = (st, session) => !!(st && st.nameSource === 'derived' && session.resumeId && session.resumeId === st.sessionId);

/** 첫 입력 글자: resume = 이어서 진행 (이유를 넣어서) · compact = /compact */
function firstInputText(cfg, kind, reason) {
  if (kind === 'resume') return resumePrompt(cfg, reason || '재시작');
  if (kind === 'compact') return '/compact';
  return null;
}

/** spec 을 주면 그 실행 사양으로 (전환 전 압축: 바뀌기 전 모델로 한 번 더 띄운다 · SPEC 8.2) · 안 주면 지금 목표 */
function runPlan(cfg, slot, state, { session, firstInput = null, reason = null, spec: given = null, unnamed = false }) {
  // live: 떠 있는 세션에 명령을 넣어 바꿀 수 있게 띄운다 (launchspec.js LIVE · engine/live.js)
  const spec = { ...(given || computeSpec(slot, state.mode, cfg)), live: LIVE };
  const text = session.newId ? null : firstInputText(cfg, firstInput, reason); // 새 대화에는 보내지 않는다 (SPEC 9)
  // 이름 없는 대화는 슬롯 이름으로 이름 붙인다 (설정 tabTitle: claude) — Claude Code 가 탭 제목을 「상태 표시 + 세션 이름」으로 쓰므로 탭으로 가기가 찾을 수 있다 (SPEC 14.7)
  //   이름 없는 대화 = 새 대화 · 아무도 이름을 안 붙인 것을 본 대화 (unnamed) — 사용자가 붙인 이름은 덮지 않는다 (모르면 붙이지 않는다)
  if (cfg.tabTitle === 'claude' && (session.newId || (unnamed && session.resumeId))) session = { ...session, name: slot.title };
  return {
    action: 'run',
    title: slot.title, // 래퍼가 탭 제목으로 (id 가 아니라 화면 이름)
    launchId: crypto.randomBytes(6).toString('hex'),
    claudePath: cfg.claudePath,
    args: [...cfg.claudePrefixArgs, ...buildArgs(spec, session, text, cfg)],
    env: launchEnv(spec, cfg), // 그 claude 에게만 (탭 제목 · launchspec.js)
    local: localOf(spec.autocompact), // 띄우기 전에 폴더 설정 파일에 (자동 압축 · 쉴 때 압축 · claude/local-settings.js — 래퍼가 쓴다)
    cwd: slotPath(cfg, slot),
    spec,
    sessionId: session.resumeId || session.newId || null,
    firstInput: text ? firstInput : null,
    reason,
  };
}

/** @param {{cfg, slots, state, slotId, phase, consume?: boolean, usedIntents?: Set<number>}} o
 *  consume=false: 의도를 지우지 않는다 (래퍼 혼자일 때) — 대신 한 번 쓴 의도(요청 시각)를 usedIntents 로 다시 쓰지 않는다 */
function planFor({ cfg, slots, state, slotId, phase, consume = true, usedIntents = null }) {
  const st = state.slots[slotId] || (state.slots[slotId] = {});
  // 종료 의도가 먼저 (빼기 + 세션도 종료: 목록에서 이미 빠졌어도 탭은 닫혀야 한다)
  if (st.stopIntent) {
    if (consume) delete st.stopIntent;
    return { action: 'stop' };
  }
  const slot = slots.find((s) => s.id === slotId);
  if (!slot) return { action: 'detach' };
  let it = st.restartIntent;
  // 꺼 둔 세션(SPEC 12.4)에 남은 재시작 의도는 쓰지 않고 거둔다 — 켜기는 꺼 둠을 먼저 풀고 의도를 남기므로 여기 오는 것은 끄기와 엇갈린 것이다 (코드 리뷰 2026-12-02)
  //   사람이 그 탭에서 claude 를 친 것(manual)은 아래에서 그대로 띄운다 (이어서 진행 메시지 없이)
  if (it && slot.parked) {
    if (consume) delete st.restartIntent;
    else if (usedIntents) usedIntents.add(it.requestedAt);
    it = null;
  }
  if (it && !(usedIntents && usedIntents.has(it.requestedAt))) {
    if (consume) delete st.restartIntent;
    else if (usedIntents) usedIntents.add(it.requestedAt);
    const session = sessionFor(cfg, slot, it.sessionId ? { sessionId: it.sessionId } : st);
    // keepSpec: 이번에 띄울 때 쓴 실행 사양 그대로 (모델을 바꾸기 전에 그 모델로 압축) — 모르면 지금 목표로
    const keep = it.keepSpec && st.launchedSpec && typeof st.launchedSpec.model === 'string' ? st.launchedSpec : null;
    return runPlan(cfg, slot, state, { session, firstInput: it.firstInput, reason: it.reason, spec: keep, unnamed: unnamedOf(st, session) });
  }
  // 사용자가 직접 끝냄 · 오류로 끝남 — 자동으로 다시 띄우지 않는다 (SPEC 10) · 기다리는 중 물어봄(poll)도 의도가 없으면 그대로
  if (phase === 'exit' || phase === 'poll') return { action: 'prompt' };
  // 꺼 둔 세션(SPEC 12.4)의 탭이 처음 뜸 (재부팅 · 배치 · 다시 만들기 · 교체 — 탭 자리는 지키고 claude 는 안 띄운다) → 기다림 (셸 탭은 평소 프롬프트)
  //   사람이 그 탭에서 claude 를 친 것(manual)은 띄운다 — 켠 것으로 본다 (데몬이 꺼 둠을 푼다 · wrappers.js)
  if (phase === 'start' && slot.parked) {
    if (consume) delete st.launchReason;
    return { action: 'prompt' };
  }
  // 처음 뜸 · 사용자가 Enter
  let firstInput = null;
  let reason = null;
  if (phase === 'start' && st.launchReason === 'boot' && state.resumePromptOnBoot) {
    firstInput = 'resume';
    reason = 'PC 재부팅';
  }
  if (phase === 'start' && consume) delete st.launchReason;
  const session = sessionFor(cfg, slot, st);
  return runPlan(cfg, slot, state, { session, firstInput, reason, unnamed: unnamedOf(st, session) });
}

module.exports = { planFor, sessionFor };
