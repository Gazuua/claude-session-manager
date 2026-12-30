'use strict';
/* 모드 (SPEC 7): mode = fable | opus | sonnet — 「자동」 모델 슬롯이 쓸 모델 (평소는 fable)
 * - 수동 전환 (사용자 요청 2026-11-28 · 모델을 하나로 고른다 — 그전에는 Fable ↔ Opus 만): 아무 모델로나 · Fable 복귀는 먼저 probe (막혀 있으면 그대로 두고 알림 · 「그래도 복귀」면 강제)
 * - 자동 전환 스위치(autoSwitch): Fable 한도 → 한도 때 모델(fallbackModel · 기본 opus) · 풀리면 → Fable. 켜고 끄기 · 다시 켜면 바로 재평가
 *   손으로 다른 모델을 골라도 (자동 전환이 켜져 있으면) 다음 초기화 때 Fable 로 돌아온다 — 계속 쓰려면 자동 전환을 끈다
 * - 모드가 바뀌면 「자동」 슬롯이 적용 대기가 되고, 재시작기가 쉴 때 다시 띄운다 · 이어서 진행 메시지는 설정을 따른다 (SPEC 9 · 사용자 결정) */
const { computeSpec, sameSpec } = require('../claude/launchspec.js');
const { blockedUntil, nextWeekly, fmtStamp } = require('../lib/schedule.js');
const { probeFable } = require('../claude/probe.js');
const { FAMILY_LABEL, FALLBACK_KEYS } = require('../claude/models.js');
const { MODEL_KEYS } = require('../config.js');
const { resumeOnRestart, fallbackModel, fableBlocked, fableLimited, limitSeen, slotState } = require('./state.js');

class ModeEngine {
  /** monitor: 감시 — cfg · slots · state · events · now · save · kick · snap · syncSnapFlags · usage(손으로 복귀하면 사용량을 파일부터 다시)
   *  probe: Fable 이 풀렸는지 확인 (claude/probe.js · 시험은 가짜) */
  constructor({ monitor, probe = (cfg) => probeFable(cfg) }) {
    this.m = monitor;
    this.probe = probe;
    this.probing = null;
  }

  get state() {
    return this.m.state;
  }

  /* ───── 자동 (SPEC 7.2 · 7.3 · 7.6 · Phase 4) ───── */

  /** 관리 중인 세션 기록에 새 Fable 한도 오류가 생겼다 */
  onFableLimit(slotId, rec) {
    const st = this.state;
    if (st.lastFableOkAt && rec.t <= st.lastFableOkAt) return; // 이미 풀린 뒤에 본 옛 오류
    const until = this.untilOf(rec);
    if (!st.fableBlockedUntil || until > st.fableBlockedUntil) st.fableBlockedUntil = until;
    const prev = st.lastLimitEvent;
    // 계정 단위라 몇십 초 사이에 몰린다 — 처음 것을 감지로 남김 · 그 뒤에 풀렸다고 볼 Fable 응답(limitSeen)이 있었으면 새로 감지한 것
    const burst = prev && rec.t - prev.t < 10 * 60_000 && st.mode !== 'fable' && limitSeen(st);
    if (!burst) st.lastLimitEvent = { slot: slotId, t: rec.t, resetsAt: rec.resetsAt, rateLimitType: rec.rateLimitType, rule: rec.rule };
    st.nextProbeAt = null;
    if (st.mode === 'fable' && st.autoSwitch) this.setMode(fallbackModel(st), 'auto-limit', { blockedUntilMs: until, note: `${slotId} 한도` });
    else this.m.save();
  }

  /** 점검마다: 자동 전환이 켜져 있으면 막힘 → 한도 때 모델 · 복귀 시각이 지나면 probe → Fable (probe 는 따로 돈다) */
  tick(t = this.m.now()) {
    const st = this.state;
    if (!st.autoSwitch) return;
    if (st.mode === 'fable' && st.fableBlockedUntil && t < st.fableBlockedUntil) {
      this.setMode(fallbackModel(st), 'auto-limit', { blockedUntilMs: st.fableBlockedUntil, note: st.lastLimitEvent ? `${st.lastLimitEvent.slot} 한도` : null });
      return;
    }
    if (st.mode === 'fable' || !st.fableBlockedUntil) return;
    const due = st.fableBlockedUntil + this.m.cfg.fableReset.bufferMinutes * 60_000;
    if (t < due || (st.nextProbeAt && t < st.nextProbeAt) || this.probing) return;
    this.runProbe()
      .then((r) => {
        if (!st.autoSwitch || st.mode === 'fable') return;
        if (r.result === 'available') this.returnToFable('auto-reset', r.at);
        else {
          st.nextProbeAt = this.m.now() + this.m.cfg.probe.retryMinutes * 60_000;
          this.m.save();
        }
      })
      .catch(() => {});
  }

  /** Fable 로 돌아간다 · 한도로 멈춘 Fable 고정 슬롯은 「Fable 한도 풀림」으로 다시 띄운다 (SPEC 7.6) */
  returnToFable(reasonCode, okAt = this.m.now(), when = 'idle') {
    const st = this.state;
    this.setMode('fable', reasonCode, { when });
    st.fableBlockedUntil = null; // 모드가 이미 fable 이었어도 (자동 전환이 꺼져 있던 경우) 막힘 표시를 지운다
    st.lastFableOkAt = Math.max(st.lastFableOkAt || 0, okAt);
    st.nextProbeAt = null;
    const snap = this.m.snap;
    for (const s of this.m.slots) {
      if (s.model !== 'fable') continue;
      const v = snap && snap.slots.find((x) => x.id === s.id);
      if (!v || v.status !== 'limit') continue;
      const sst = slotState(st, s.id);
      sst.forceRelaunch = true;
      sst.pendingReason = 'Fable 한도 풀림';
      sst.pendingResume = true; // 한도에 걸려 멈춘 세션 — 끊긴 일을 잇게 이어서 진행 메시지를 보낸다
      sst.applyWhen = 'idle';
      this.markBy(sst, reasonCode);
    }
    this.m.save();
    if (this.m.kick) this.m.kick();
  }

  /** 모드를 바꾼다 · 목표가 바뀐 슬롯에 이유를 적어 둔다 (재시작기가 쉴 때 다시 띄움 · when = now 면 지금 — 전체 설정에서 고른 것) */
  setMode(to, reasonCode, { blockedUntilMs = null, note = null, when = 'idle' } = {}) {
    const st = this.state;
    const from = st.mode;
    const t = this.m.now();
    if (from === to) return false;
    const before = new Map(this.m.slots.map((s) => [s.id, computeSpec(s, from, this.m.cfg)]));
    st.mode = to;
    st.modeSince = t;
    st.modeReason = reasonCode;
    // Fable 이 아닌 모델로: 복귀 예정 = 알려 준 시각 · 이미 알던 시각 · 없으면 다음 초기화 (Opus ↔ Sonnet 사이로 옮길 때는 알던 시각 그대로)
    if (to !== 'fable') st.fableBlockedUntil = blockedUntilMs || st.fableBlockedUntil || nextWeekly(t, this.m.cfg.fableReset);
    else st.fableBlockedUntil = null;
    const why = `모델 전환(${FAMILY_LABEL[from]} → ${FAMILY_LABEL[to]})`;
    const snap = this.m.snap;
    for (const s of this.m.slots) {
      if (sameSpec(before.get(s.id), computeSpec(s, to, this.m.cfg))) continue;
      const sst = slotState(st, s.id);
      sst.pendingReason = why;
      // 이어서 진행 메시지 (SPEC 9)
      // · Fable 이 아닌 모델로 갈 때: 설정(이어서 진행 · 모두 · 끊긴 세션 · 없음)을 따른다 — 여기서는 비워 두고, 재시작기가 끄는 순간의 설정과 세션 상태로 정한다
      //   (한도는 계정 단위라 다른 세션은 몇십 초 뒤에 걸린다 → 지금 정하면 「끊긴 세션」을 놓친다)
      // · Fable 로 돌아올 때: 보내지 않는다 — 쉬던 세션이라 끊긴 일이 없고, 보내면 문맥 전체를 바로 읽는다 (사용자 결정 2026-11-14)
      //   한도로 멈춰 있던 세션만 예외 (설정이 「없음」이면 그것도 보내지 않는다)
      const v = snap && snap.slots.find((x) => x.id === s.id);
      if (to === 'fable') sst.pendingResume = resumeOnRestart(st) !== 'none' && !!(v && v.stopped);
      else delete sst.pendingResume;
      sst.applyWhen = when === 'now' ? 'now' : 'idle';
      this.markBy(sst, reasonCode);
    }
    const tz = this.m.cfg.fableReset.tz;
    this.m.events.append({
      kind: 'switch',
      action: `전환 · ${FAMILY_LABEL[from]} → ${FAMILY_LABEL[to]}`,
      text: [reasonCode.startsWith('manual') ? '수동' : null, note, to !== 'fable' && st.fableBlockedUntil > t ? `복귀 ${fmtStamp(st.fableBlockedUntil, tz)}` : null].filter(Boolean).join(' · '),
    });
    this.m.save();
    if (this.m.kick) this.m.kick();
    return true;
  }

  /** 누가 바꿨나: 손으로 고른 모델(manual-*)은 사용자가 누른 것 — 재시작 횟수 제한에서 뺀다 · 자동 전환은 센다 (restarter.js) */
  markBy(sst, reasonCode) {
    if (String(reasonCode).startsWith('manual')) sst.applyBy = 'user';
    else delete sst.applyBy;
  }

  /** 수동 전환 (SPEC 7.2 · 14.4): 고른 모델로 (Opus 전환 · Sonnet 전환) · Fable 복귀 · when = 언제 다시 띄울지 (쉴 때 · now) */
  async manual(target, { force = false, when = 'idle' } = {}) {
    if (!MODEL_KEYS.includes(target)) return { ok: false, error: 'target' };
    if (target !== 'fable') {
      const changed = this.setMode(target, `manual-${target}`, { when });
      return { ok: true, mode: this.state.mode, changed };
    }
    let probe = null;
    if (!force) {
      probe = await this.runProbe();
      if (probe.result !== 'available') return { ok: false, mode: this.state.mode, probe: probe.result };
    }
    const was = this.state.mode;
    this.returnToFable('manual-fable', probe && probe.result === 'available' ? probe.at : this.m.now(), when);
    if (this.m.usage) this.m.usage.forget(); // 초기화권을 쓴 뒤의 복귀일 수 있다 — 사용량은 파일의 값부터 다시 (engine/usage.js)
    return { ok: true, mode: this.state.mode, changed: was !== 'fable', probe: probe ? probe.result : 'skipped' };
  }

  async runProbe() {
    if (!this.probing) {
      this.probing = Promise.resolve(this.probe(this.m.cfg)).finally(() => (this.probing = null));
    }
    const r = await this.probing;
    this.state.lastProbe = { at: r.at, result: r.result, detail: r.detail };
    this.m.events.append({ kind: 'switch', level: r.result === 'unknown' ? 'warn' : 'info', action: 'Fable 확인', text: r.result === 'available' ? '풀림' : r.result === 'blocked' ? '막힘' : `모름 · ${r.detail}` });
    this.m.save();
    return r;
  }

  /** 자동 전환 켜기/끄기 (SPEC 7.3) — 다시 켜면 바로 재평가 */
  setAutoSwitch(enabled) {
    const st = this.state;
    if (st.autoSwitch === !!enabled) return false;
    st.autoSwitch = !!enabled;
    st.nextProbeAt = null;
    this.m.events.append({ kind: 'switch', action: enabled ? '자동 전환 켬' : '자동 전환 끔' });
    this.m.save();
    if (enabled) this.tick();
    return true;
  }

  /** 한도 때 갈 모델 (SPEC 7.3): opus · sonnet — 다음 한도 전환부터 (지금 모드는 그대로) */
  setFallback(v) {
    if (!FALLBACK_KEYS.includes(v)) return { ok: false, status: 400, error: 'fallbackModel' };
    if (fallbackModel(this.state) === v) return { ok: true, changed: false };
    this.state.fallbackModel = v;
    this.m.events.append({ kind: 'settings', action: '한도 때 모델', text: FAMILY_LABEL[v] });
    this.m.save();
    if (this.m.syncSnapFlags) this.m.syncSnapFlags();
    return { ok: true, changed: true };
  }

  /** 화면에 줄 모드 (status.mode · SPEC 14.6)
   *  models = 고를 수 있는 모델 · fallback = 한도 때 갈 모델 · blocked = 복귀 예정 시각 전 · limited = 한도 오류를 보고 막힘 (이때 Fable 로 떠 있는 세션은 먼저 압축하지 않는다 · SPEC 8.2)
   *  returnDue = 한도 때문에 다른 모델인데 복귀 예정 시각이 지났다 (손으로 고른 것뿐이면 아니다 — 알릴 일이 없다) */
  view(t = this.m.now()) {
    const st = this.state;
    const bufMs = this.m.cfg.fableReset.bufferMinutes * 60000;
    return {
      mode: st.mode,
      models: MODEL_KEYS,
      fallback: fallbackModel(st),
      fallbacks: FALLBACK_KEYS,
      autoSwitch: st.autoSwitch,
      since: st.modeSince,
      reason: st.modeReason,
      fableBlockedUntil: st.fableBlockedUntil,
      okAt: st.lastOkAt || null, // 마지막으로 응답을 받은 때 · 그중 Fable — 한도가 풀렸는지 (lib/limits.js accountLimits)
      fableOkAt: st.lastFableOkAt || null,
      blocked: fableBlocked(st, t),
      limited: fableLimited(st, t),
      returnDue: st.mode !== 'fable' && !!st.fableBlockedUntil && t >= st.fableBlockedUntil + bufMs && limitSeen(st),
      lastLimit: st.lastLimitEvent,
      lastProbe: st.lastProbe,
      nextProbeAt: st.nextProbeAt || null,
      probing: !!this.probing,
    };
  }

  /** 한도 오류를 받았을 때 복귀 예정 시각 */
  untilOf(limit) {
    return blockedUntil(limit, this.m.cfg.fableReset);
  }
}

module.exports = { ModeEngine };
