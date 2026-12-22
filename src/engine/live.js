'use strict';
/* 떠 있는 세션에 명령 넣기 (사용자 요청 2026-12-03 · SPEC 8.3): 다시 띄우지 않고 그 탭에 /compact · /model · /effort 를 친다
 * 다시 띄우면 프롬프트 캐시가 식어 문맥 전체를 비싸게 다시 읽는다 — 떠 있는 세션에 치면 캐시가 그대로다 (압축도 따뜻한 캐시로 한다)
 * Claude Code 2.1.335 에서 확인 (FINDINGS 10.69):
 *   - /model <별칭>: 바로 바뀐다 · 캐시가 따뜻하고 계열이 바뀌면 확인 창이 한 번 뜬다 → Enter 한 번 더 (바꾸기)
 *   - /effort <단계> · /effort auto · /effort ultracode · /effort ultracode off: 바로 바뀐다 (Ultracode 는 그 세션에만)
 *   - /model · /effort 는 고른 값을 Claude Code 의 기본값(~/.claude/settings.json)에도 저장한다 — 데몬이 띄우는 세션은 늘 --model · --effort 를 넘겨 영향이 없다
 *   - 자동 압축 설정은 폴더 설정 파일로 (claude/local-settings.js — 파일이 바뀌면 바로 다시 읽는다)
 * 넣은 /model · /effort 는 기록의 결과 줄을 보고서야 띄운 사양을 바꾼다 (engine/live-ack.js · 2026-12-04) — 기한까지 안 보이면 다시 띄워 맞춘다
 * 넣기 전 확인 · 입력은 win/console-input.js (작업 명령과 같다 · 셸 탭이면 셸 · 래퍼 탭이면 래퍼) */
const { verifyTab } = require('../win/console-input.js');
const { LIVE, effortOf, launchText, resumePrompt } = require('../claude/launchspec.js');
const { localOf, writeLocal } = require('../claude/local-settings.js');
const { slotPath } = require('../slots.js');
const { resumeOnRestart } = require('./state.js');
const { ACK_MS, typedState, ackNeed, ackState } = require('./live-ack.js');

const GAP_MS = 1500; // 명령 사이 (앞 명령이 끝나기를)
const CONFIRM_MS = 2500; // /model 뒤 확인 창이 뜨기를 기다렸다가 Enter (안 뜨면 빈 입력의 Enter — 아무 일도 없다 · 늦게 뜨면 결과 줄이 안 생겨 확인에서 걸린다)
const COMPACT_WATCH_MS = 5 * 60_000; // 시킨 압축의 기한 (wrappers.js · slot-power.js 와 같다 · records.js 가 본다)
const HOLD_RETRIES = 3; // 사용자가 누른 일이 탭 확인에서 보류되면 더 해 보는 횟수 (restarter.js 와 같다)
const HOLD_RETRY_MS = 3000;
const FAIL_MAX = 3; // 콘솔에 넣기가 이만큼 이어서 실패하면 그 탭에는 넣을 수 없는 것 — 적용은 다시 띄워 맞춘다 (점검마다 끝없이 치지 않는다 · 리뷰 2026-12-22)
const LIVE_IDLE_MS = 3000; // 사용자가 누른 일을 명령으로 넣을 때 「쉴 때」로 보는 시간 — 끊을 일이 없어 idleDebounceSec(45초)를 기다리지 않는다 (응답이 막 끝난 순간만 피한다)

/** 띄운 사양 → 바꿀 사양: 칠 명령 · 폴더 설정 파일에 쓸 값 · 넣는 값(typed — 결과 줄로 확인 · live-ack.js) — 이 방식으로 띄운 세션이 아니면 null (다시 띄운다)
 *  순서: 모델 → effort → Ultracode (모델을 바꾸면 effort 를 다시 친다 — 모델마다 저장된 effort 로 바뀌지 않게 · effort 를 치면 켜 둔 Ultracode 도 다시) */
function livePlan(from, to, env = process.env) {
  if (!from || !to || !from.live) return null; // 그전 방식(effort 환경 변수 · 자동 압축 옵션)으로 띄운 세션 · 손으로 띄운 세션
  const cmds = [];
  const typed = { model: null, effort: null, ultra: null }; // ultra = 넣은 Ultracode (결과 줄을 기다리지는 않는다 — 「탭에서 바꿈」을 가를 때만 · live-ack.js)
  const model = from.model !== to.model;
  if (model) {
    cmds.push({ text: `/model ${to.model}`, confirm: true });
    typed.model = to.modelKey;
  }
  const fe = effortOf(from, env);
  const te = effortOf(to, env);
  const effort = model || fe !== te;
  if (effort) {
    cmds.push({ text: `/effort ${te || 'auto'}` });
    typed.effort = te || 'auto';
  }
  if (!!from.ultracode !== !!to.ultracode || (effort && to.ultracode)) {
    cmds.push({ text: to.ultracode ? '/effort ultracode' : '/effort ultracode off' });
    typed.ultra = !!to.ultracode;
  }
  const a = localOf(from.autocompact);
  const b = localOf(to.autocompact);
  return { cmds, local: JSON.stringify(a) === JSON.stringify(b) ? null : b, typed };
}

/** 띄운 사양을 바꾼다 (결과 줄을 봤다 · 확인할 것이 없었다) */
function commitLive(m, slotId, st, to, text) {
  st.launchedSpec = { ...to, live: LIVE };
  delete st.liveApply;
  m.events.append({ kind: 'restart', action: '적용', slot: slotId, text });
}

/** 이 세션에는 더 넣지 않고 다시 띄워 맞춘다 (restarter.js liveOf 가 live 0 을 본다) — 다시 뜨면 다시 이 방식 */
function giveUp(st, spec, reason) {
  delete st.liveApply;
  st.launchedSpec = { ...spec, live: 0 };
  st.forceRelaunch = true;
  st.pendingReason = reason;
}

class Live {
  /** m: 감시(monitor) — procQuery · sendInputFn · sleepFn(시험은 바로) · state · events · save */
  constructor(m) {
    this.m = m;
    this.fails = new Map(); // 슬롯 → 넣기가 이어서 실패한 횟수
  }

  /** 넣은 /model · /effort 확인 (점검마다 · 기록을 읽은 뒤 · SPEC 8.3) — rows: 그 점검의 슬롯 줄 (summary)
   *  결과 줄이 다 보이면 띄운 사양을 바꾼다 (적용) · 기한까지 안 보이면 이 세션에는 더 넣지 않고 다시 띄워 맞춘다
   *  (무엇이 먹었는지 모른다 — 데몬이 믿는 사양과 실제가 어긋난 채 두지 않는다) */
  watch(rows, t) {
    const m = this.m;
    for (const row of rows) {
      const st = m.state.slots[row.slot.id];
      const a = ackState(st, row.summary, t);
      if (!a || a === 'wait') continue;
      const la = st.liveApply;
      if (a === 'ok') commitLive(m, row.slot.id, st, la.to, la.text);
      else if (!row.ent) delete st.liveApply; // 넣은 직후 세션이 끝났다 — 확인할 것이 없다 (다음에 뜰 때 그때의 목표로)
      else {
        giveUp(st, st.launchedSpec || la.to, '적용 확인 안 됨');
        m.events.append({ kind: 'restart', level: 'warn', action: '적용 확인 안 됨', slot: row.slot.id, text: `${a.missing.join(' · ')} · 다시 띄움` });
      }
      m.save();
    }
  }

  sleep(ms) {
    return typeof this.m.sleepFn === 'function' ? this.m.sleepFn(ms) : new Promise((r) => setTimeout(r, ms));
  }

  /** 그 탭에 차례로 넣는다 — steps: { esc } · { text, confirm? } (글 + Enter) → { ok } | { ok: false, why }
   *  넣기 전에 대상 탭을 확인한다 (verifyTab) · 넣다가 실패하면 throw (code) */
  async type(slot, st, steps) {
    const r = await verifyTab({ slot, st, query: this.m.procQuery });
    if (!r.ok) return r;
    for (const s of steps) {
      if (s.esc) await this.m.sendInputFn(r.pid, { esc: true });
      else await this.m.sendInputFn(r.pid, { text: s.text.replace(/[\r\n]+/g, ' '), enter: true });
      await this.sleep(s.confirm ? CONFIRM_MS : GAP_MS);
      if (s.confirm) {
        await this.m.sendInputFn(r.pid, { text: '', enter: true });
        await this.sleep(GAP_MS);
      }
    }
    return { ok: true };
  }
}

/** 떠 있는 세션에 넣는다 (SPEC 8.3): 압축이면 /compact (전환 전 압축 · 재시작 전 압축 · 끄기 전 압축의 상태도) · 적용이면 /model · /effort · 폴더 설정 파일
 *  일하는 중에 「지금」이면 먼저 Esc (작업 즉시 중단과 같다) → 끊긴 일이 있으면 이어서 진행 메시지 */
/** r: 재시작기 (restarter.js — cfg · m · hold · holds · queue · wake · preState · now) */
async function runLive(r, job, v, slot, st, t, plan, { counted, label, ctxText }) {
  const { cfg } = r;
  const ev = r.m.events;
  if (cfg.dryRun) {
    ev.append({ kind: 'restart', action: `${label} (dry-run)`, slot: slot.id, text: '입력' });
    return;
  }
  const cut = job.when === 'now' && ((v.busy && v.shell == null) || v.status === 'ask'); // 백그라운드 셸만 도는 세션은 쉬는 중이다 — 끊을 일이 없다 (Esc · 이어서 진행 없이)
  const steps = cut ? [{ esc: true }] : [];
  let resume = false;
  if (plan.compact) steps.push({ text: '/compact' });
  else {
    // 넣는 값을 먼저 적어 둔다 — 넣다가 실패해도 이미 들어간 명령의 결과 줄을 「탭에서 바꿈」으로 보지 않게 (기한은 넣은 뒤에 다시 잡는다)
    st.liveTyped = typedState(st.liveTyped, plan.typed || {}, t, t + ACK_MS);
    // 이어서 진행 메시지: 정해 둔 것(Fable 한도 풀림 · Fable 복귀)이면 그대로 · 아니면 설정을 따르되 끊긴 일이 있을 때만 (한도로 멈춤 · 지금 끊음 — 세션을 끄지 않으니 끊긴 일이 없으면 보낼 까닭이 없다 · 보내면 새 모델이 문맥 전체를 바로 읽는다)
    resume = job.bySetting ? resumeOnRestart(r.m.state) !== 'none' && (cut || !!v.stopped) : job.firstInput === 'resume';
    if (plan.local) {
      try {
        writeLocal(slotPath(cfg, slot), plan.local);
      } catch (e) {
        r.hold(slot.id, '적용 보류', `설정 파일 · ${e.code || 'error'}`, t);
        return;
      }
    }
    steps.push(...plan.cmds);
    if (resume) steps.push({ text: resumePrompt(cfg, job.reason || '설정 변경') });
  }
  let res;
  try {
    res = steps.length ? await r.m.live.type(slot, st, steps) : { ok: true };
  } catch (e) {
    res = { ok: false, failed: true, why: String(e.code || 'error').slice(0, 40) };
  }
  const { fails } = r.m.live;
  if (!res.ok) {
    r.hold(slot.id, `${label} ${res.failed ? '실패' : '보류'}`, res.why, t);
    fails.set(slot.id, res.failed ? (fails.get(slot.id) || 0) + 1 : 0);
    if (fails.get(slot.id) >= FAIL_MAX) {
      fails.delete(slot.id);
      if (!plan.compact) giveUp(st, st.launchedSpec, '적용 실패');
      else if (job.pre || job.asPre) st.preCompact = { ...r.preState(st, t), phase: 'failed' }; // 압축 없이 그대로 전환
      else if (plan.then === 'restart') r.queue.push({ ...job, afterCompact: true }); // 압축 없이 다시 띄운다
      r.m.save();
      return;
    }
    const tries = job.holds || 0;
    if (job.user && tries < HOLD_RETRIES && !r.queue.some((q) => q.slot === slot.id)) {
      r.queue.push({ ...job, holds: tries + 1 });
      r.wake(HOLD_RETRY_MS);
    }
    return;
  }
  r.holds.delete(slot.id);
  fails.delete(slot.id);
  if (counted) st.restartHistory = [...(st.restartHistory || []).filter((x) => t - x < 3600e3), t];
  if (plan.compact) {
    // 압축 흔적을 기다린다 (records.js 가 끝 · 할 것 없음 · 실패를 · watchCompact 가 취소 · 기한을 본다)
    st.compactWatch = { since: t, deadline: t + COMPACT_WATCH_MS };
    if (job.pre || job.asPre) {
      const was = (job.asPre && st.preCompact) || null;
      st.preCompact = was ? { ...was, phase: 'running', at: t, deadline: t + cfg.preSwitchCompact.timeoutSec * 1000 } : r.preState(st, t, job.asPre ? { adopted: true } : {});
    }
    if (plan.then === 'restart') r.queue.push({ ...job, afterCompact: true }); // 압축이 끝나면 다시 띄운다 (runnable 이 기다린다)
    st.applyWhen = null;
    ev.append({ kind: 'restart', action: label, slot: slot.id, text: `${ctxText}${cut ? ' · 끊고' : ''}` });
  } else {
    st.pendingReason = null;
    st.forceRelaunch = false;
    st.applyWhen = null;
    delete st.pendingResume;
    delete st.applyBy;
    st.liveAt = t; // 이 뒤의 응답 · 한도 오류는 넣은 뒤의 것으로 본다 (views.js)
    const until = r.now() + ACK_MS;
    st.liveTyped = typedState(st.liveTyped, plan.typed || {}, t, until);
    const text = [launchText(plan.to, resume ? 'resume' : null) || '그대로', job.reason].filter(Boolean).join(' · ');
    const need = ackNeed(plan.typed || {});
    if (need) {
      // 결과 줄을 기다린다 (Live.watch) — 그동안 띄운 사양은 그대로 · 적용 대기로도 보지 않는다 (views.js) · 이 슬롯의 다른 일은 기다린다 (restarter.js runnable)
      st.liveApply = { at: t, deadline: until, to: { ...plan.to, live: LIVE }, need, text };
      r.wake(ACK_MS + 1000);
    } else commitLive(r.m, slot.id, st, plan.to, text); // 확인할 결과 줄이 없다 (Ultracode · effort auto · 폴더 설정 파일)
  }
  r.m.save();
}

module.exports = { Live, livePlan, runLive, COMPACT_WATCH_MS, LIVE_IDLE_MS };

