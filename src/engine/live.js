'use strict';
/* 떠 있는 세션에 명령 넣기 (사용자 요청 2026-12-03 · SPEC 8.3): 다시 띄우지 않고 그 탭에 /compact · /model · /effort 를 친다
 * 다시 띄우면 프롬프트 캐시가 식어 문맥 전체를 비싸게 다시 읽는다 — 떠 있는 세션에 치면 캐시가 그대로다 (압축도 따뜻한 캐시로 한다)
 * Claude Code 2.1.335 에서 확인 (FINDINGS 10.69):
 *   - /model <별칭>: 바로 바뀐다 · 캐시가 따뜻하고 계열이 바뀌면 확인 창이 한 번 뜬다 → Enter 한 번 더 (바꾸기)
 *   - /effort <단계> · /effort auto · /effort ultracode · /effort ultracode off: 바로 바뀐다 (Ultracode 는 그 세션에만)
 *   - /model · /effort 는 고른 값을 Claude Code 의 기본값(~/.claude/settings.json)에도 저장한다 — 데몬이 띄우는 세션은 늘 --model · --effort 를 넘겨 영향이 없다
 *   - 자동 압축 설정은 폴더 설정 파일로 (claude/local-settings.js — 파일이 바뀌면 바로 다시 읽는다)
 * 넣기 전 확인 · 입력은 win/console-input.js (작업 명령과 같다 · 셸 탭이면 셸 · 래퍼 탭이면 래퍼) */
const { verifyTab } = require('../win/console-input.js');
const { LIVE, effortOf, launchText, resumePrompt } = require('../claude/launchspec.js');
const { localOf, writeLocal } = require('../claude/local-settings.js');
const { slotPath } = require('../slots.js');
const { resumeOnRestart } = require('./state.js');

const GAP_MS = 1500; // 명령 사이 (앞 명령이 끝나기를)
const CONFIRM_MS = 2500; // /model 뒤 확인 창이 뜨기를 기다렸다가 Enter (안 뜨면 빈 입력의 Enter — 아무 일도 없다)
const COMPACT_WATCH_MS = 5 * 60_000; // 시킨 압축의 기한 (wrappers.js 와 같다 · records.js 가 본다)
const HOLD_RETRIES = 3; // 사용자가 누른 일이 탭 확인에서 보류되면 더 해 보는 횟수 (restarter.js 와 같다)
const HOLD_RETRY_MS = 3000;
const LIVE_IDLE_MS = 3000; // 사용자가 누른 일을 명령으로 넣을 때 「쉴 때」로 보는 시간 — 끊을 일이 없어 idleDebounceSec(45초)를 기다리지 않는다 (응답이 막 끝난 순간만 피한다)
const CHECK_MS = 30_000; // 넣은 /model 의 결과 줄이 기록에 적히기를 기다리는 시간 (실제 1초 안) — 안 적히면 안 먹은 것이다
const GRACE_MS = 20_000; // 데몬이 친 /model · /effort 가 기록에 적히는 데 걸리는 시간 — 이 안의 것은 「탭에서 바꿈」이 아니다 (views.js · records.js)

/** 띄운 사양 → 바꿀 사양: 칠 명령 · 폴더 설정 파일에 쓸 값 — 이 방식으로 띄운 세션이 아니면 null (다시 띄운다)
 *  순서: 모델 → effort → Ultracode (모델을 바꾸면 effort 를 다시 친다 — 모델마다 저장된 effort 로 바뀌지 않게 · effort 를 치면 켜 둔 Ultracode 도 다시) */
function livePlan(from, to, env = process.env) {
  if (!from || !to || !from.live) return null; // 그전 방식(effort 환경 변수 · 자동 압축 옵션)으로 띄운 세션 · 손으로 띄운 세션
  const cmds = [];
  const model = from.model !== to.model;
  if (model) cmds.push({ text: `/model ${to.model}`, confirm: true });
  const fe = effortOf(from, env);
  const te = effortOf(to, env);
  const effort = model || fe !== te;
  if (effort) cmds.push({ text: `/effort ${te || 'auto'}` });
  if (!!from.ultracode !== !!to.ultracode || (effort && to.ultracode)) cmds.push({ text: to.ultracode ? '/effort ultracode' : '/effort ultracode off' });
  const a = localOf(from.autocompact);
  const b = localOf(to.autocompact);
  return { cmds, local: JSON.stringify(a) === JSON.stringify(b) ? null : b };
}

class Live {
  /** m: 감시(monitor) — procQuery · sendInputFn · sleepFn(시험은 바로) */
  constructor(m) {
    this.m = m;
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
  const cut = job.when === 'now' && (v.busy || v.status === 'ask');
  const steps = cut ? [{ esc: true }] : [];
  let resume = false;
  if (plan.compact) steps.push({ text: '/compact' });
  else {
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
    ev.append({ kind: 'restart', level: 'warn', action: `${label} 실패`, slot: slot.id, text: String(e.code || 'error').slice(0, 40) });
    return;
  }
  if (!res.ok) {
    r.hold(slot.id, `${label} 보류`, res.why, t);
    const tries = job.holds || 0;
    if (job.user && tries < HOLD_RETRIES && !r.queue.some((q) => q.slot === slot.id)) {
      r.queue.push({ ...job, holds: tries + 1 });
      r.wake(HOLD_RETRY_MS);
    }
    return;
  }
  r.holds.delete(slot.id);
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
    st.launchedSpec = { ...plan.to, live: LIVE };
    st.pendingReason = null;
    st.forceRelaunch = false;
    st.applyWhen = null;
    delete st.pendingResume;
    delete st.applyBy;
    // 넣은 /model 이 먹었는지 기록으로 확인한다 (checkLive) — 기록이 있는 세션만 (첫 응답 전에는 볼 줄이 없다)
    if (plan.cmds.some((c) => c.confirm) && v.actual && v.actual.lastAt) st.liveCheck = { until: r.now() + CHECK_MS, reason: job.reason || null };
    else delete st.liveCheck;
    st.liveAt = t; // 이 뒤로는 바꾼 모델로 본다 (한도로 멈춘 Fable 세션 · 응답 전 표시 — views.js)
    st.liveUntil = r.now() + GRACE_MS; // 이때까지 기록에 적히는 /model · /effort 는 데몬이 친 것
    ev.append({ kind: 'restart', action: '적용', slot: slot.id, text: [launchText(plan.to, resume ? 'resume' : null) || '그대로', job.reason].filter(Boolean).join(' · ') });
  }
  r.m.save();
}

/** 넣은 명령이 먹었는지 (SPEC 8.3 · 2026-12-05): /model 을 넣었으면 기록에 그 결과 줄이 적힌다 (records.js 가 보면 liveCheck 를 지운다)
 *  기한까지 안 적혔으면 안 먹은 것이다 (Claude Code 의 창에 걸림 · 그 탭에서 치던 글과 섞임) — 데몬은 바꾼 줄 알고 화면도 그렇게 보여 한도에 막힌 모델로 남는다
 *  → 경고를 남기고 그 세션은 다시 띄워 맞춘다 (명령 넣기 표지를 지우고 적용 대기로 — 재시작기가 쉴 때 다시 띄운다 · 횟수 제한을 받는다)
 *  r: 재시작기 (m) · 점검마다 부른다 */
function checkLive(r, snap, t) {
  for (const v of snap.slots) {
    const st = r.m.state.slots[v.id];
    const c = st && st.liveCheck;
    if (!c || t <= c.until) continue;
    delete st.liveCheck;
    if (!v.running || !st.launchedSpec) continue;
    st.launchedSpec = { ...st.launchedSpec, live: 0 };
    st.forceRelaunch = true;
    st.pendingReason = c.reason || '적용 확인';
    r.m.events.append({ kind: 'restart', level: 'warn', action: '적용 확인 안 됨', slot: v.id, text: '모델 · 다시 띄움' });
    r.m.save();
  }
}

module.exports = { Live, livePlan, runLive, checkLive, GRACE_MS, COMPACT_WATCH_MS, LIVE_IDLE_MS };

