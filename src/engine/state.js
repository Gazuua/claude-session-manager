'use strict';
/* 상태 파일 data/state.json (SPEC 7.1 · 16): 모드 · 자동 전환 · 복귀 예정 · 슬롯별 실행 정보 · 기록을 읽은 위치 · 언제 쓰는가 (StateSaver) */
const path = require('node:path');
const { readJsonOrQuarantine, writeJsonAtomic } = require('../lib/store.js');
const { FALLBACK_KEYS } = require('../claude/models.js');
const { MODEL_KEYS } = require('../config.js');
const { OK_AFTER_MS } = require('../lib/limits.js');

const stateFile = (cfg) => path.join(cfg.dataDir, 'state.json');

/** 이어서 진행 메시지 (SPEC 9 · 사용자 요청 2026-11-16): 데몬이 세션을 다시 띄울 때 누구에게 보낼까
 *  — 모드가 Opus 로 바뀜 · 슬롯 설정 변경 · 수동 세션 재시작 · 옛 버전 세션 재시작
 *  all = 모두 · cut = 끊긴 세션만 (한도 오류로 멈춰 있거나 작업 중에 끈 것) · none = 보내지 않음 — 값 → 로그 · 화면의 이름 */
const RESUME_LABEL = { all: '모두', cut: '끊긴 세션', none: '없음' };
const RESUME_ON_RESTART = Object.keys(RESUME_LABEL);
const resumeOnRestart = (st) => (st && RESUME_ON_RESTART.includes(st.resumeOnRestart) ? st.resumeOnRestart : 'all');

/** Fable 한도 때 갈 모델 (SPEC 7.3 · 자동 전환 · 사용자 요청 2026-11-28): opus(기본) · sonnet */
const fallbackModel = (st) => (st && FALLBACK_KEYS.includes(st.fallbackModel) ? st.fallbackModel : 'opus');

/** 슬롯 하나의 상태 (state.slots[id]) — 없으면 만든다 (적을 때 · 읽기만 하면 state.slots[id] || {}) */
const slotState = (state, id) => state.slots[id] || (state.slots[id] = {});

function initialState(now = Date.now()) {
  return {
    version: 1,
    mode: 'fable', // 「자동」 슬롯이 쓸 모델: fable(평소) · opus · sonnet
    fallbackModel: 'opus', // Fable 한도 때 갈 모델
    autoSwitch: true,
    modeSince: now,
    modeReason: 'init',
    fableBlockedUntil: null,
    lastLimitEvent: null,
    lastFableOkAt: null,
    lastOkAt: null, // 어느 세션이든 마지막으로 응답을 받은 때 (한도가 초기화 시각 전에 풀렸는지 — 초기화권 · lib/limits.js)
    lastProbe: null,
    modelSeen: {}, // 계열 → 최근에 본 실제 모델 이름 { label: 'Fable 5.2', t } (engine/modelnames.js · 화면의 모델 이름)
    resumePromptOnBoot: false,
    resumeOnRestart: 'all',
    cutoverPending: false,
    usageWarned: {}, // 사용량을 알린 주기 (engine/usage.js · 한도마다 초기화 시각)
    loginWarned: null, // 로그인 만료를 알린 단계 · 시각 (engine/login.js · 같은 것을 다시 알리지 않게)
    bootLogonId: null, // --boot 로 슬롯을 띄운 로그인 (SPEC 17 · 같은 로그인에서 두 번 띄우지 않음)
    slots: {}, // id → { launchedSpec, sessionId, wrapperPid, claudePid, procStart, restartIntent, stopIntent, pendingApply, lastRestartAt }
    transcripts: {}, // sessionId → { file, offset, summary }
    asks: {}, // 슬롯 id → 지금 답 대기 { pid, reason, since } (engine/asks.js — 데몬이 다시 떠도 같은 질문을 또 알리지 않게)
    days: {}, // 슬롯 id → 오늘 한 일 { key: 현지 날짜, work: 「작업 중」 시간 ms, compacts } (engine/records.js · SPEC 14.13)
  };
}

/** @returns {{ state: object, fresh: boolean }} fresh = 처음 만듦 (첫 판단은 기록에서 · SPEC 7.5) */
function loadState(cfg, { now = Date.now(), onWarn = () => {} } = {}) {
  const raw = readJsonOrQuarantine(stateFile(cfg), null, onWarn);
  if (!raw || typeof raw !== 'object') return { state: initialState(now), fresh: true };
  const base = initialState(now);
  const st = { ...base, ...raw, slots: { ...(raw.slots || {}) }, transcripts: { ...(raw.transcripts || {}) } };
  if (!MODEL_KEYS.includes(st.mode)) {
    onWarn(`state.mode 값 이상: ${st.mode} → fable`);
    st.mode = 'fable';
  }
  if (!FALLBACK_KEYS.includes(st.fallbackModel)) {
    if (raw.fallbackModel !== undefined) onWarn(`state.fallbackModel 값 이상: ${st.fallbackModel} → opus`);
    st.fallbackModel = 'opus';
  }
  // 옛 이름 resumeOnSwitch (2026-11-16 에 잠깐 쓴 이름) 으로 저장된 값은 새 이름으로 옮긴다
  if (raw.resumeOnRestart === undefined && RESUME_ON_RESTART.includes(raw.resumeOnSwitch)) st.resumeOnRestart = raw.resumeOnSwitch;
  delete st.resumeOnSwitch;
  if (!RESUME_ON_RESTART.includes(st.resumeOnRestart)) {
    onWarn(`state.resumeOnRestart 값 이상: ${st.resumeOnRestart} → all`);
    st.resumeOnRestart = 'all';
  }
  return { state: st, fresh: false };
}

const saveState = (cfg, state) => writeJsonAtomic(stateFile(cfg), state);

const PERSIST_MS = 15_000; // 점검마다 바뀌는 값만 바뀌었을 때 쓰는 간격
// 응답이 올 때마다 바뀌는 시각(lastOkAt · lastFableOkAt · modelSeen)도 (2026-12-22 리뷰 — 빠져 있어 일하는 세션이 있으면 점검마다 썼다)
const coreOf = (state) => JSON.stringify({ ...state, transcripts: null, days: null, lastOkAt: null, lastFableOkAt: null, modelSeen: null });

/** 상태 파일 쓰기 — 바뀌었을 때만 · 점검마다 바뀌는 값(기록을 읽은 위치 · 오늘 작업 시간 · 마지막 응답 시각)만 바뀌었으면 15초에 한 번
 *  (점검 주기가 짧아져도 디스크에 쓰는 횟수는 그대로 · 의도 · 설정 같은 그 밖의 것은 바로) */
class StateSaver {
  /** write(state): 실제로 쓰기 · onError(e): 못 썼을 때 */
  constructor({ write, now = Date.now, onError = () => {} }) {
    this.write = write;
    this.now = now;
    this.onError = onError;
    this.last = null; // 마지막으로 쓴 것 · lastCore = 그중 자주 바뀌는 값을 뺀 것 · at = 쓴 때
    this.lastCore = null;
    this.at = 0;
  }

  /** 점검마다: 바뀌었으면 쓴다 */
  changed(state, t = this.now()) {
    const json = JSON.stringify(state);
    if (json === this.last) return;
    const core = coreOf(state);
    if (core === this.lastCore && t - this.at < PERSIST_MS) return;
    this.put(state, json, core, t);
  }

  /** 지금 쓴다 (의도 · 설정을 바꾼 자리에서) */
  save(state, t = this.now()) {
    this.put(state, JSON.stringify(state), coreOf(state), t);
  }

  put(state, json, core, t) {
    try {
      this.write(state);
      this.last = json;
      this.lastCore = core;
      this.at = t;
    } catch (e) {
      this.onError(e);
    }
  }
}

/** 지금 Fable 이 막혀 있는가 (알고 있는 한도 · 복귀 시각 전) */
const fableBlocked = (st, t) => !!st.fableBlockedUntil && t < st.fableBlockedUntil;
/** 한도 오류를 봤고 그 뒤에 Fable 응답이 없다 (시각과 상관없이) — 손으로 다른 모델을 고른 것만으로는 아니다
 *  한도 뒤 5분 안의 응답은 치지 않는다: 한도 전에 보낸 요청이 늦게 끝난 것일 수 있다 (lib/limits.js 와 같은 기준 · 2026-12-02 리뷰 —
 *  그 응답 하나로 풀린 것으로 보고 막힌 Fable 로 전환 전 압축을 세션마다 헛돌았다 · 5분 안의 진짜 풀림은 probe 가 본다) */
const limitSeen = (st) => !!st.lastLimitEvent && !(st.lastFableOkAt && st.lastFableOkAt > st.lastLimitEvent.t + OK_AFTER_MS);
/** 지금 한도 오류를 보고 막혀 있는가 — 손으로 다른 모델로 바꾼 것만으로는 아니다 (그때 Fable 은 아직 쓸 수 있다) */
const fableLimited = (st, t) => fableBlocked(st, t) && limitSeen(st);

module.exports = { initialState, loadState, saveState, StateSaver, PERSIST_MS, RESUME_ON_RESTART, RESUME_LABEL, resumeOnRestart, fallbackModel, slotState, fableBlocked, fableLimited, limitSeen };
