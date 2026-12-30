'use strict';
/* 재시작 (SPEC 8): 적용 대기 · 사용자 요청을 큐에 넣고, 같은 탭에서 다시 띄운다
 * - 쉴 때: idle 이 idleDebounceSec 이상 이어졌을 때 (한도로 멈춘 세션은 기다리지 않음) · 지금: 바로
 * - 실행할 수 있는 일은 한꺼번에 (restartGapSec 이 0 보다 크면 그 간격으로 하나씩) · 횟수 제한(같은 슬롯 minIntervalMin · 한 시간 maxPerHour — 사용자가 누른 것은 빼고:
 *   재시작 · 압축 · 「지금」 적용 · 대시보드에서 바꾼 설정 · 손으로 고른 모델 — 자동 전환만 센다 · 2026-11-29)
 * - 전환 전 압축 (SPEC 8.2): 모델이 바뀔 때(모드 전환 · 슬롯 설정 · 전체 모델) 문맥이 크면 두 번에 나눠 띄운다 —
 *   ① 바뀌기 전 모델 그대로 /compact (state.slots[id].preCompact = running) → 기록에 압축 흔적(done) 또는 기한 · 한도(failed) → ② 새 모델로
 * - 이어서 진행 메시지 (SPEC 9): 슬롯에 정해 둔 것(Fable 복귀 · Fable 한도 풀림)이 없으면 설정(이어서 진행 · 모두 · 끊긴 세션 · 없음)을 따른다
 *   — 일에 bySetting 을 달아 두면 끄는 순간에 정한다 (적용 대기 · 수동 재시작 · 옛 버전 세션 재시작 모두 같다)
 * - 켜기 (SPEC 12.4): 꺼진 세션을 띄우는 일(start)도 여기서 한다 — 실행하는 점검의 탭 유무로 정한다 (탭이 없으면 작업 창에 새 탭 · 있으면 그 탭에서)
 * - 끄기 전 확인은 win/kill.js (verifyEnd) · 끄기는 감시가 받은 함수 (monitor.js killFn · 백그라운드로 넘어간 대화는 bgStopFn — SPEC 10.5) — 여기는 언제 · 무엇을 다시 띄울지만
 * - dry-run 이면 의도도 쓰지 않고 끄지도 않는다. 할 일만 로그에 남긴다 */
const crypto = require('node:crypto');
const { verifyEnd } = require('../win/kill.js');
const { kTok } = require('../lib/format.js');
const { resumeOnRestart, fableLimited, slotState } = require('./state.js');
const { limitOver, acctOf } = require('../lib/limits.js');
const { computeSpec } = require('../claude/launchspec.js');
const { livePlan, runLive, LIVE_IDLE_MS } = require('./live.js');
const { comingAt } = require('./wrappers.js');
const RELAUNCH_WAIT_MS = 120_000; // 다시 뜨기를 기다리는 시간 (SPEC 8 절차 5)
const START_WAIT_MS = 60_000; // 켜기를 누른 뒤 「켜는 중」으로 보는 시간 — 그동안 또 누른 것은 받지 않는다 (탭이 둘이 되지 않게)
const HOLD_RETRIES = 3; // 사용자가 누른 일이 끌 대상 확인에서 보류되면 더 해 보는 횟수 (세션 파일을 쓰는 순간 · 프로세스 조회 실패 — 잠깐이다)
const HOLD_RETRY_MS = 3000; // 그 간격 (점검 주기를 기다리지 않는다)

class Restarter {
  /** monitor: 감시 — cfg · state · slots · events · now · save · launch · launchedAt(띄운 때 · monitor.js) · wake · live(명령 넣기) · power(끄기 전 압축 뒤 끄기) · lastBySlot · bgStopFn(백그라운드 세션 멈추기) · nudger(손으로 띄운 claude 를 끈 탭 정리)
   *  kill · query · readSession: 감시가 받은 바깥 함수 (끄기 · 프로세스 조회 · 세션 파일 — 기본값이 없다: 시험은 가짜를 넘긴다) */
  constructor({ monitor, kill, query, readSession, now = () => monitor.now() }) {
    this.m = monitor;
    this.kill = kill;
    this.query = query;
    this.readSession = readSession;
    this.now = now;
    this.queue = []; // { id, slot, reason, firstInput, bySetting, when, user, requestedAt }
    this.inflight = new Map(); // slot → { jobId, prevPid, sessionId, at, deadline, retried, job }
    this.starts = new Map(); // slot → 켜기를 누른 때 (뜨면 지운다)
    this.holds = new Map(); // slot → 마지막 「… 보류」 경고 { key, at } (같은 것은 한 시간에 한 번)
    this.lastRunAt = 0;
    this.busy = false;
  }

  get cfg() {
    return this.m.cfg;
  }

  /** 큐에 넣는다 (같은 슬롯의 대기 중인 것은 새 것으로 바꾼다 · 사용자 요청이 자동 요청을 이긴다) */
  enqueue(job) {
    const j = { id: crypto.randomBytes(4).toString('hex'), requestedAt: this.now(), when: 'idle', user: false, firstInput: 'resume', ...job };
    const i = this.queue.findIndex((q) => q.slot === j.slot);
    if (i >= 0) {
      if (this.queue[i].user && !j.user) return this.queue[i];
      this.queue.splice(i, 1);
    }
    this.queue.push(j);
    return j;
  }

  /** 설정을 바꿨다: 그 슬롯의 대기 중인 적용 · 전환 전 압축을 거둔다 (다음 점검이 새 목표로 다시 넣는다) — 사람이 누른 것은 남긴다
   *  켜기 (코드 리뷰 2026-11-26) · 재시작 (다시 뜨며 바꾼 설정을 받는다 · now = 「지금」 적용이면 재시작도 지금) · 지금 압축 (「지금」 적용이면 거둔다) (리뷰 2026-12-22) */
  cancel(slotId, { now = false } = {}) {
    this.queue = this.queue.filter((q) => q.slot !== slotId || q.start || q.restart || (!now && q.user && !q.pre && q.firstInput === 'compact'));
    if (now) for (const q of this.queue) if (q.slot === slotId && q.restart) q.when = 'now';
  }

  /** 그 슬롯의 일을 모두 거둔다 (끄기 · 빼기): 대기 중인 것(켜기도) · 다시 뜨기를 기다리던 것(안 뜨면 「다시 시도」로 또 띄운다) · 켜기를 누른 기록
   *  띄운 기록(launchedAt)은 남긴다 — 그 탭은 실제로 오는 중이다 (꺼 둔 슬롯이면 와서 기다린다 · 지우면 켜기가 탭을 하나 더 띄운다) */
  drop(slotId) {
    this.queue = this.queue.filter((q) => q.slot !== slotId);
    this.inflight.delete(slotId);
    this.starts.delete(slotId);
    this.holds.delete(slotId);
  }

  /** 켜기 (SPEC 12.4): 꺼진 세션을 띄우는 일을 넣는다 — 이어서 진행 메시지는 보내지 않는다 (사용자가 꺼 둔 것 · 끊긴 일이 없다) */
  start(slotId) {
    this.starts.set(slotId, this.now());
    return this.enqueue({ slot: slotId, start: true, reason: null, firstInput: null, when: 'now', user: true });
  }

  /** 띄웠는데 아직 안 보이는가 (떠 있지 않은 슬롯에 묻는다 · 어느 길로 띄웠든): 탭이 오는 중 (monitor.launchedAt) · 닿은 탭에서 뜨는 중 (wrappers.js comingAt) */
  launchingOf(slotId, t = this.now()) {
    return [this.m.launchedAt.get(slotId), comingAt(this.m.state.slots[slotId])].some((at) => Number.isFinite(at) && t - at < START_WAIT_MS);
  }

  /** 켜는 중인가: 켜기를 누른 지 얼마 안 됐거나 · 다른 길로 탭을 띄웠고 아직 안 떴다 (또 띄우면 같은 대화에 탭이 둘이 된다) */
  startingOf(slotId, t = this.now()) {
    const at = this.starts.get(slotId);
    return (at !== undefined && t - at < START_WAIT_MS) || this.launchingOf(slotId, t);
  }

  /** 점검마다: 적용 대기 슬롯을 큐에 넣고 · 다시 뜨기를 확인하고 · 하나를 실행한다 */
  async tick(snap) {
    this.checkInflight(snap);
    const t = this.now();
    for (const [id, at] of this.starts) {
      const v = snap.slots.find((x) => x.id === id);
      if (!v || v.running || t - at >= START_WAIT_MS) this.starts.delete(id); // 떴다 · 목록에서 빠졌다 · 오래됐다
    }
    for (const [id, at] of this.m.launchedAt) {
      const v = snap.slots.find((x) => x.id === id);
      if (!v || (!(at > snap.now) && (v.tab || v.running)) || t - at >= START_WAIT_MS) this.m.launchedAt.delete(id); // 빠졌다 · 닿았다(탭이 보인다) · 떴다 · 오래됐다 — 띄우기 전에 만든 목록의 탭은 옛 탭이다 (같은 점검에서 탭을 다시 만든 뒤 · FINDINGS 10.87)
    }
    // 기다리는 전환 전 압축은 점검마다 다시 본다 — 넣은 뒤에 문맥이 줄었으면(그사이 손으로 압축) 거둔다 → 아래에서 바로 전환을 넣는다
    //   (넣을 때의 문맥으로 정한 것을 쉴 때까지 들고 있다가 또 압축했다 · FINDINGS 10.59) · 다시 시도는 그대로 둔다 (꺼져 있어 문맥을 볼 수 없다)
    this.queue = this.queue.filter((j) => !j.pre || j.retry || this.wantsPreCompact(snap.slots.find((x) => x.id === j.slot) || {}, t));
    if (this.m.power) for (const v of snap.slots) await this.m.power.offAfter(v, t); // 끄기 전 압축이 끝난 세션을 끈다 (SPEC 8.3 · 12.4)
    for (const v of snap.slots) {
      if (this.m.state.slots[v.id] && this.m.state.slots[v.id].offAfterCompact) continue; // 끄기 전 압축 중 — 적용 대기를 넣지 않는다
      // 전환 전 압축 기록은 그 전환이 끝났거나(목표 모델로 뜸) 거둬졌을 때(목표가 떠 있는 모델로 돌아감) 지운다 — 띄운 사양으로 본다 (적용 대기 표시는 한 점검쯤 흔들릴 수 있다)
      const known = this.m.state.slots[v.id]; // 여기서는 만들지 않는다 (상태가 괜히 바뀌어 저장되지 않게)
      if (known && known.preCompact && v.launched && v.launched.model === v.target.model) delete known.preCompact;
      if (!v.pending || this.inflight.has(v.id) || this.queue.some((q) => q.slot === v.id)) continue;
      const st = slotState(this.m.state, v.id);
      const pc = st.preCompact;
      if (pc && pc.phase === 'running') {
        // 압축하다 한도에 걸렸다 = 압축을 시작한 뒤의 한도 오류 · 지금도 걸린 한도 — 풀린 한도의 「멈춤」(새 응답 전까지 남는다 · SPEC 7.7)은 압축을 막지 않는다
        const hit = !!v.stopped && (v.stopped.t >= pc.at || this.held(v, t));
        if (t <= pc.deadline && !hit) continue; // 압축이 끝나기를 기다린다 (기록에 압축 흔적이 생기면 records.js 가 done 으로 바꾼다)
        pc.phase = 'failed'; // 기한이 지났거나 압축하다 한도에 걸렸다 → 기다리지 않고 그대로 전환
        st.compactWatch = null;
        this.m.events.append({ kind: 'restart', level: 'warn', action: '전환 전 압축 실패', slot: v.id, text: `${hit ? '한도로 멈춤' : `압축 흔적 없음 · ${Math.round(this.cfg.preSwitchCompact.timeoutSec / 60)}분`} · 그대로 전환` });
        this.m.save();
      }
      // 사용자가 누른 것인가 (횟수 제한에서 뺀다 · SPEC 8): 「지금」 적용 · 대시보드에서 바꾼 설정 · 손으로 고른 모델 (applyBy) — 자동 전환만 센다
      if (!pc && this.wantsPreCompact(v, t)) {
        if (st.compactWatch) {
          // 시킨 압축이 이미 돌고 있다 (지금 압축 · 전체 압축) → 끊고 또 하지 않는다. 그 압축을 전환 전 압축으로 삼는다 (끝나면 전환)
          st.preCompact = this.preState(st, t, { adopted: true });
          st.applyWhen = null;
          this.m.events.append({ kind: 'restart', action: '전환 전 압축', slot: v.id, text: '돌고 있는 압축을 기다림' });
          this.m.save();
          continue;
        }
        const when = st.applyWhen === 'now' ? 'now' : 'idle';
        this.enqueue({ slot: v.id, reason: '전환 전 압축', firstInput: 'compact', keepSpec: true, pre: true, when, user: when === 'now' || st.applyBy === 'user' });
        continue;
      }
      // 압축을 마쳤거나(done) 못 했으면(failed) 그 전환을 잇는다 — 이유 · 언제 · 이어서 진행 메시지 여부는 압축 전에 적어 둔 것
      const when = (pc ? pc.when : st.applyWhen) === 'now' ? 'now' : 'idle';
      // 이어서 진행 메시지 (SPEC 9): 슬롯에 정해 둔 것이 있으면 그것 (true · false — Fable 복귀 · Fable 한도 풀림 · mode.js)
      // · 없으면 설정(이어서 진행)을 따른다 (bySetting — 끄는 순간에 정한다 · runJob)
      const fixed = pc ? pc.resume : st.pendingResume;
      const resume = typeof fixed === 'boolean' ? { firstInput: fixed ? 'resume' : null } : { bySetting: true };
      const byUser = pc ? !!pc.user : st.applyBy === 'user';
      // afterPre = 압축 때 이미 한 번으로 셌다 (횟수 제한) — 돌고 있던 압축을 삼은 것(adopted)은 세지 않았으니 이 전환을 센다
      this.enqueue({ slot: v.id, reason: (pc && pc.reason) || st.pendingReason || '설정 변경', ...resume, when, user: when === 'now' || byUser, afterPre: !!pc && !pc.adopted });
    }
    await this.pumpStarts(snap);
    await this.pump(snap);
  }

  /** 켜기 (SPEC 12.4): 대기 중인 켜기를 한 번에 한다 — 끄는 일이 없어 쉴 때 · 간격 · 횟수 제한을 기다리지 않는다
   *  탭이 없는 슬롯들은 슬롯 순서대로 창 하나에 (전체 켜기 · 재부팅 때 띄우는 것과 같다) · 탭이 있는 슬롯은 의도를 남겨 그 탭이 띄운다 */
  async pumpStarts(snap) {
    if (this.busy) return;
    const jobs = this.queue.filter((j) => j.start && !this.inflight.has(j.slot));
    if (!jobs.length) return;
    this.queue = this.queue.filter((j) => !jobs.includes(j));
    this.busy = true;
    try {
      const open = [];
      const wake = [];
      for (const job of jobs) {
        const slot = this.m.slots.find((s) => s.id === job.slot);
        const v = snap.slots.find((x) => x.id === job.slot);
        if (!slot || !v || v.running) continue; // 그 사이에 떴다 · 목록에서 빠졌다
        if (this.launchingOf(slot.id)) continue; // 그 사이에 다른 길(빠진 세션 띄우기 등)로 띄웠으면 그 탭을 기다린다
        if (v.tab) wake.push(job);
        else open.push(slot);
      }
      if (open.length) await this.openTabs(open);
      for (const job of wake) await this.runJob(job, snap);
    } finally {
      this.busy = false;
    }
  }

  /** 전환 전 압축을 할 것인가 (SPEC 8.2 · 2026-11-23 어떤 모델로 바뀌든): 띄울 모델이 지금 떠 있는 모델과 다르고 · 문맥이 크다
   *  새 모델이 큰 문맥을 처음부터 다시 읽지 않게, 바꾸기 전 모델로 먼저 줄인다 (지금 모델로 압축할 수 없으면 하지 않는다 · canCompactBefore)
   *  user = 사용자가 누른 압축을 전환 전 압축으로 삼을 때 (compactJob) — 마지막 응답 뒤에 압축했는지는 보지 않는다 (누른 압축이다) */
  wantsPreCompact(v, t = this.now(), { user = false } = {}) {
    const pc = this.cfg.preSwitchCompact;
    if (!pc || !pc.enabled || !this.cfg.compactEnabled) return false;
    if (!this.canCompactBefore(v, t)) return false;
    if (!user && v.compacted) return false; // 마지막 응답 뒤에 이미 압축했다 (손으로 · 쉴 때) — 또 넣어도 「압축할 것 없음」이다 (기준이 낮아도 두 번 하지 않는다)
    return !!(v.actual && v.actual.ctx >= pc.minTokens);
  }

  /** 바뀌기 전 모델(지금 떠 있는 모델)로 압축할 수 있는가: 관리 탭에 떠 있고 · 그 모델로 압축할 수 있다 (beforeModelOk) */
  canCompactBefore(v, t = this.now()) {
    return !!v && !!v.running && !!v.wrapper && this.beforeModelOk(v, t);
  }

  /** 띄운 모델로 압축해도 되는가 (떠 있는지는 안 본다 — runJob 이 asPre 를 다시 볼 때도 쓴다): 띄울 모델이 띄운 모델과 다르고 · 막혀 있지 않다
   *  안 되는 것: 지금도 걸린 한도로 멈춘 세션 · 막혀 있는 Fable (한도 때 Opus 로) — 풀린 한도의 「멈춤」은 된다 (새 응답 전까지 남는다 · SPEC 7.7 · 코드 리뷰 2026-12-02) */
  beforeModelOk(v, t = this.now()) {
    if (!v.launched || !v.launched.model || !v.target || v.launched.model === v.target.model) return false;
    if (this.held(v, t)) return false;
    return !(v.launched.model === 'fable' && fableLimited(this.m.state, t));
  }

  /** 지금도 걸려 있는 한도로 멈췄나 (commands.js 와 같은 기준 · lib/limits.js) — 한도 종류를 모르면 걸린 것으로 */
  held(v, t = this.now()) {
    if (!v.stopped) return false;
    return v.stopped.kind ? !limitOver(v.stopped, t, acctOf(this.m.state)) : true;
  }

  /** 지금 압축 · 전체 압축의 일 (SPEC 8.1): 적용 대기 중 모델이 바뀌는 세션이면 지금 모델로 압축하고 그것을 전환 전 압축으로 삼는다 (8.2 · asPre)
   *  — 목표 모델로 띄워 압축하면 새 모델이 문맥 전체를 처음부터 읽는다 (코드 리뷰 2026-12-02)
   *  조건은 전환 전 압축과 같다 (설정 · 문맥 크기 · 지금 모델로 압축할 수 있음 · wantsPreCompact) — 아니면 전처럼 목표 모델로 한 번에 */
  compactJob(v, t = this.now()) {
    return { firstInput: 'compact', ...(v && v.pending && this.wantsPreCompact(v, t, { user: true }) ? { keepSpec: true, asPre: true } : {}) };
  }

  /** 「… 보류」 경고: 슬롯 · 까닭마다 한 번 (같은 것은 한 시간에 한 번) — 적용 대기는 점검마다 다시 넣어 또 보류된다 (5초마다 쌓였다 · 코드 리뷰 2026-12-02) */
  hold(slotId, action, why, t) {
    const key = `${action}|${why}`;
    const h = this.holds.get(slotId);
    if (h && h.key === key && t - h.at < 3600e3) return;
    this.holds.set(slotId, { key, at: t });
    this.m.events.append({ kind: 'restart', level: 'warn', action, slot: slotId, text: why });
  }

  /** 전환 전 압축의 상태 (state.slots[id].preCompact): 원래 전환의 이유 · 언제 · 이어서 진행 메시지(정해 둔 것이 있을 때만 — 없으면 전환할 때의 설정) · 누가
   *  — 압축 뒤에 그대로 잇는다 (다시 띄우면 슬롯의 적용 대기 이유는 지워진다) · 기한 안에 압축 흔적이 없으면 그대로 전환한다 */
  preState(st, t, extra = {}) {
    return { phase: 'running', at: t, deadline: t + this.cfg.preSwitchCompact.timeoutSec * 1000, reason: st.pendingReason || '설정 변경', when: st.applyWhen === 'now' ? 'now' : 'idle', ...(typeof st.pendingResume === 'boolean' ? { resume: st.pendingResume } : {}), ...(st.applyBy === 'user' ? { user: true } : {}), ...extra };
  }

  /** 데몬이 친 압축이 끝난 세션을 이제 끊어도 되나 (재시작 · 끄기 전 압축 뒤): 그새 새 일을 시작했으면 기다린다 · 쉬면 잠깐만 (45초를 또 기다리지 않는다) */
  settled(v, t = this.now()) {
    return !v.running || !!v.stopped || (!v.busy && v.status !== 'ask' && (!v.since || t - v.since >= LIVE_IDLE_MS));
  }

  /** shell = 백그라운드 셸만 도는 세션도 쉬는 것으로 (명령을 넣는 일 — 끊을 것이 없다 · 다시 띄우면 셸이 꺼지니 그때는 아니다) */
  idleEnough(v, t, need = this.cfg.idleDebounceSec * 1000, shell = false) {
    if (v.stopped) return true; // 한도로 멈춘 세션은 기다리지 않는다
    if (shell && v.shell != null) return !!v.since && t - v.since >= need;
    if (v.status !== 'idle' && v.status !== 'pending') return false;
    if (v.busy) return false;
    return !!v.since && t - v.since >= need;
  }
  /** 쉰 지 얼마면 되나: 사용자가 누른 일을 명령으로 넣을 때(v.live · SPEC 8.3)는 잠깐 — 끊을 일이 없다 · 다시 띄우는 일 · 자동 전환은 idleDebounceSec */
  idleNeed(j, v) {
    return j.user && !j.restart && v.live ? LIVE_IDLE_MS : this.cfg.idleDebounceSec * 1000;
  }

  /** 횟수 제한: 같은 슬롯 minIntervalMin 안에 다시 안 함 · 한 시간 maxPerHour 넘으면 멈추고 경고 */
  withinLimits(st, t) {
    const lim = this.cfg.restartLimits;
    const hist = (st.restartHistory || []).filter((x) => t - x < 3600e3);
    if (hist.length && t - hist[hist.length - 1] < lim.minIntervalMin * 60e3) return { ok: false, why: 'interval' };
    if (hist.length >= lim.maxPerHour) return { ok: false, why: 'hour' };
    return { ok: true };
  }

  /** 지금 실행할 수 있는 일인가: 다시 뜨기를 기다리는 슬롯이 아니고 · 「지금」이거나 충분히 쉬었거나 꺼져 있다
   *  켜기(start)는 pumpStarts 만 한다 — 여기서 집으면 탭이 없는 슬롯은 「재시작 보류 · 탭 없음」으로 사라진다 (코드 리뷰 2026-11-26) */
  runnable(j, snap, t) {
    if (j.start || this.inflight.has(j.slot)) return false;
    const st = this.m.state.slots[j.slot] || {};
    if (st.liveApply) return false; // 넣은 /model · /effort 의 결과 줄을 기다린다 (SPEC 8.3 · live.js watch — 기한 20초)
    const v = snap.slots.find((x) => x.id === j.slot);
    if (j.afterCompact) return !!v && !st.compactWatch && this.settled(v, t); // 재시작 전 압축이 끝나기를 (SPEC 8.3) · 그새 시작한 일은 끊지 않는다 (「지금」도 — 누를 때는 쉬던 세션이다)
    return !!v && (j.when === 'now' || this.idleEnough(v, t, this.idleNeed(j, v), this.typesOnly(j, v)) || !v.running);
  }

  /** 적용 대기에서 나온, 명령만 넣는 일인가 (다시 띄우지 않는다 · 압축은 아니다) */
  typesOnly = (j, v) => !!v.live && !j.restart && !j.retry && j.firstInput !== 'compact';

  /** 실행할 수 있는 일을 모두 한꺼번에 한다 (쉴 때를 기다리는 것은 남긴다 · 2026-11-29 — 전에는 점검 한 번에 하나라 8개에 2분 · FINDINGS 10.53)
   *  restartGapSec 이 0 보다 크면 그 간격으로 하나씩 — 간격도 · 쉴 때를 기다리는 것도 점검 주기를 기다리지 않고 그때에 깨운다 (monitor.wake) */
  async pump(snap) {
    if (this.busy || !this.queue.length) return;
    const t = this.now();
    const gap = this.cfg.restartGapSec * 1000;
    let ready = this.queue.filter((j) => this.runnable(j, snap, t));
    if (ready.length && gap > 0) {
      const wait = this.lastRunAt + gap - t;
      if (wait > 0) this.wake(wait);
      ready = wait > 0 ? [] : ready.slice(0, 1);
    }
    if (ready.length) {
      this.queue = this.queue.filter((j) => !ready.includes(j));
      this.busy = true;
      try {
        const done = await Promise.allSettled(ready.map((job) => this.runJob(job, snap)));
        const bad = done.find((d) => d.status === 'rejected');
        if (bad) throw bad.reason;
      } finally {
        this.busy = false;
        this.lastRunAt = this.now();
      }
      // 간격을 두는 설정이면 남은 일은 간격 뒤에 (횟수 제한으로 되돌아온 일은 빼고 — 그것은 점검마다 다시 본다)
      if (gap > 0 && this.queue.some((j) => !ready.includes(j) && this.runnable(j, snap, this.now()))) this.wake(gap);
    }
    this.wakeWhenIdle(snap);
  }

  /** 쉴 때를 기다리는 일: 쉰 지 idleDebounceSec 가 차는 가장 이른 때에 깨운다 (그사이 일을 시작하면 그때 다시 잰다) */
  wakeWhenIdle(snap) {
    const t = this.now();
    let due = Infinity;
    for (const j of this.queue) {
      if (j.start || (j.when === 'now' && !j.afterCompact) || this.inflight.has(j.slot)) continue;
      const v = snap.slots.find((x) => x.id === j.slot);
      if (!v || !v.running || !v.since) continue;
      if (!(this.typesOnly(j, v) && v.shell != null) && (v.busy || (v.status !== 'idle' && v.status !== 'pending'))) continue;
      const at = v.since + (j.afterCompact ? LIVE_IDLE_MS : this.idleNeed(j, v));
      if (at > t) due = Math.min(due, at);
    }
    if (due !== Infinity) this.wake(due - t);
  }

  /** ms 뒤에 한 번 더 점검 (시험의 가짜 감시에는 없다) */
  wake = (ms) => typeof this.m.wake === 'function' && this.m.wake(ms);

  /** 다시 띄우지 않고 명령을 넣을 일인가 (SPEC 8.3) → 넣을 것 | null (다시 띄운다) — 관리 탭에 떠 있는 세션 · 압축(지금 · 전체 · 전환 전)은 어느 세션이든 /compact (손으로 띄운 세션을 재시작 + /compact 로 강제로 끈 적이 있다 · FINDINGS 10.75)
   *  - 적용 대기 → /model · /effort · 폴더 설정 파일 (live.js livePlan): 명령을 넣을 수 있게 띄운 세션(launchedSpec.live)만 — 나머지는 띄운 사양을 몰라 다시 띄운다
   *  아닌 것: 켜기 · 재시작 단추 · 업데이트 재시작(다시 띄우는 것이 목적) · 다시 시도 · 꺼져 있는 세션 */
  liveOf(job, v, st, slot) {
    if (!this.cfg.liveInput || job.start || job.restart || job.retry || !v.running || !v.wrapper || v.bg || !this.m.live) return null; // 백그라운드로 넘어간 대화(v.bg)는 다시 띄워 탭으로 되돌린다 (SPEC 10.5)
    if (job.firstInput === 'compact') return { compact: true };
    if (!st.launchedSpec || !st.launchedSpec.live) return null;
    const to = computeSpec(slot, this.m.state.mode, this.cfg);
    const plan = livePlan(st.launchedSpec, to);
    return plan ? { to, ...plan } : null;
  }

  /** 다시 띄우기 · 끄기 전에 먼저 압축할 것인가 (SPEC 8.3 · 사용자 요청 2026-12-03 「세션 종료 전 압축」): 관리 탭에 떠 있고 · 쉬는 중이고 · 문맥이 크고 · 지금 모델로 압축할 수 있다
   *  설정은 전환 전 압축과 같다 (preSwitchCompact.enabled · minTokens) · 일하는 중(지금 끊기)이면 하지 않는다 · 이미 압축한 세션도 */
  compactFirst(v, t = this.now()) {
    const pc = this.cfg.preSwitchCompact;
    if (!pc || !pc.enabled || !this.cfg.compactEnabled || !this.cfg.liveInput || !this.m.live) return false;
    if (!v || !v.running || !v.wrapper || v.bg || v.busy || v.status === 'ask' || v.compacted || v.compacting) return false;
    if (this.held(v, t) || (v.launched && v.launched.model === 'fable' && fableLimited(this.m.state, t))) return false;
    return !!(v.actual && v.actual.ctx >= pc.minTokens);
  }

  async runJob(job, snap) {
    const { cfg } = this;
    const ev = this.m.events;
    const slot = this.m.slots.find((s) => s.id === job.slot);
    const v = snap.slots.find((x) => x.id === job.slot);
    if (!slot || !v) return;
    const st = slotState(this.m.state, slot.id);
    const t = this.now();
    // 켜기(start)는 pumpStarts 가 탭이 있는 꺼진 슬롯만 넘긴다 (셸 탭의 평소 프롬프트 · 「세션 종료됨」) → 아래에서 의도를 남기면 그 탭이 띄운다
    const noTab = !v.tab && v.bg === 'only'; // 탭 없이 백그라운드에서만 도는 대화 (SPEC 10.5): 멈춘 뒤 새 탭에서 잇는다
    if ((!v.tab && !noTab) || (v.running && !v.wrapper)) {
      this.hold(slot.id, '재시작 보류', v.running ? '기존 탭' : '탭 없음', t);
      return;
    }
    // 횟수 제한: 사용자가 누른 것은 빼고 · 전환 전 압축 뒤의 전환은 압축 때 이미 한 번으로 셌다
    const counted = !job.user && !job.afterPre;
    if (counted) {
      const lim = this.withinLimits(st, t);
      if (!lim.ok) {
        if (lim.why === 'hour' && (!st.limitWarnedAt || t - st.limitWarnedAt >= 3600e3)) {
          st.limitWarnedAt = t;
          ev.append({ kind: 'restart', level: 'warn', action: '재시작 멈춤', slot: slot.id, text: `한 시간 ${cfg.restartLimits.maxPerHour}번` });
        }
        this.queue.push(job); // 제한이 풀리면 다시
        return;
      }
    }
    // 지금 압축을 전환 전 압축으로 삼은 일(asPre)은 실행할 때 다시 본다 — 그사이 목표가 떠 있는 모델로 돌아왔거나 · 띄운 모델로 압축할 수 없게 됐으면
    //   (기다리는 동안 한도에 걸림 · Fable 이 막힘) 그냥 목표 모델로 압축한다 (막힌 모델로 /compact 하면 압축 없이 전환만 된다 · 코드 리뷰 2026-12-02)
    if (job.asPre && !this.beforeModelOk(v, t)) Object.assign(job, { asPre: false, keepSpec: false });
    const label = job.pre ? '전환 전 압축' : job.start ? '켜기' : job.firstInput === 'compact' ? '압축' : '재시작';
    const ctxText = `문맥 ${kTok(v.actual && v.actual.ctx)}`;
    // 떠 있는 세션이면 다시 띄우지 않고 명령을 넣는다 (SPEC 8.3 · 2026-12-03 — 다시 띄우면 캐시가 식어 문맥 전체를 다시 읽는다)
    const live = this.liveOf(job, v, st, slot);
    if (live) return runLive(this, job, v, slot, st, t, live, { counted, label: live.compact ? label : '적용', ctxText });
    // 다시 띄우는 재시작(재시작 단추 · 전체 재시작 · Claude Code 업데이트)은 문맥이 크면 먼저 압축한다 — 다시 뜬 claude 가 작은 문맥에서 시작하게
    if (job.restart && !job.afterCompact && this.compactFirst(v, t)) return runLive(this, job, v, slot, st, t, { compact: true, then: 'restart' }, { counted: false, label: '재시작 전 압축', ctxText });
    let target = null;
    if (v.running) {
      target = await verifyEnd({ cfg, slot, st, bg: v.bg, entry: this.m.lastBySlot && this.m.lastBySlot.get(slot.id), query: this.query, readSession: this.readSession });
      if (!target.ok) {
        this.hold(slot.id, `${label} 보류`, target.why, t);
        // 사용자가 누른 일(재시작 · 압축)은 잠깐의 실패로 사라지지 않게 몇 번 더 해 본다 — 적용 대기에서 나온 일은 다음 점검이 다시 넣는다
        const tries = job.holds || 0;
        if (job.user && tries < HOLD_RETRIES && !this.queue.some((q) => q.slot === slot.id)) {
          this.queue.push({ ...job, holds: tries + 1 });
          this.wake(HOLD_RETRY_MS);
        }
        return;
      }
    }
    if (cfg.dryRun) {
      ev.append({ kind: 'restart', action: `${label} (dry-run)`, slot: slot.id, text: job.pre ? ctxText : job.reason || '' });
      return;
    }
    // 이어서 진행 메시지를 설정대로 (bySetting · 이어서 진행 · SPEC 9): 끄는 순간의 설정과 세션 상태로 정한다
    //    모두 → 보낸다 · 끊긴 세션 → 한도 오류로 멈춰 있거나 작업 중에 끄는 것만 · 없음 → 보내지 않는다
    //    한 번 정하면 그대로다 (다시 시도할 때는 세션이 이미 꺼져 있어 알 수 없다)
    if (job.bySetting) {
      const send = resumeOnRestart(this.m.state);
      job.firstInput = send === 'all' || (send === 'cut' && (v.stopped || v.busy)) ? 'resume' : null;
      job.bySetting = false;
    }
    // 1. 재시작 의도를 남긴다 (래퍼가 claude 종료를 보고 이것을 받아 같은 탭에서 다시 띄운다)
    //    keepSpec = 띄울 때 쓴 실행 사양 그대로 (전환 전 압축: 바뀌기 전 모델로 /compact)
    //    sessionId 는 따로 들고 있는다 — 끄기를 기다리는 사이에 래퍼가 의도를 받아 가면 지워진다 (2단계 뒤에 st.restartIntent 를 읽다가 던졌다 · FINDINGS 10.74)
    const sessionId = (target && target.sessionId) || st.sessionId || null;
    st.restartIntent = { reason: job.reason, firstInput: job.firstInput, sessionId, requestedAt: t, jobId: job.id, ...(job.keepSpec ? { keepSpec: true } : {}) };
    // 전환 전 압축을 이미 한 번 한 뒤면(전환이 쉴 때를 기다리는 중) 그때 적어 둔 것을 그대로 쓴다 — 슬롯의 이유는 그때 지워졌다 (끄기가 실패하면 그것으로 되돌린다)
    const was = (job.asPre && st.preCompact) || null;
    if (job.pre || job.asPre) {
      // 원래 전환의 이유 · 언제 · 이어서 진행 메시지를 적어 둔다 (다시 띄우면 슬롯의 것은 지워진다) · 지금 압축을 삼은 것(asPre)은 세지 않았으니 뒤의 전환을 센다 (adopted)
      st.preCompact = was ? { ...was, phase: 'running', at: t, deadline: t + this.cfg.preSwitchCompact.timeoutSec * 1000 } : this.preState(st, t, job.asPre ? { adopted: true } : {});
      if (job.pre) ev.append({ kind: 'restart', action: '전환 전 압축', slot: slot.id, text: ctxText });
    }
    st.applyWhen = null;
    if (counted) st.restartHistory = [...(st.restartHistory || []).filter((x) => t - x < 3600e3), t];
    st.lastRestartAt = t;
    this.m.save();
    // 2. 끈다 (claude 가 꺼져 있으면 래퍼가 기다리며 묻다가 의도를 받는다)
    if (target) {
      try {
        if (target.job) await this.m.bgStopFn(target.job); // 백그라운드로 넘어간 대화: 그 작업을 멈춘다 (대화는 남는다 — 탭에서 잇는다)
        if (target.pid) await this.kill(target.pid);
        if (noTab) await this.m.launch(cfg, [slot]); // 의도는 새 탭의 래퍼가 받는다
      } catch (e) {
        delete st.restartIntent;
        // 이 일이 만든 전환 전 압축 기록만 지운다 — 있던 것(이미 끝난 압축의 이유 · 이어서 진행 메시지)은 되돌린다 (지우면 전환이 「설정 변경」으로 간다 · 코드 리뷰 2026-12-02)
        if (was) st.preCompact = was;
        else if (job.pre || job.asPre) delete st.preCompact;
        this.m.save();
        this.hold(slot.id, `${label} 실패`, String(e.code || 'error').slice(0, 40), t); // 적용 대기는 점검마다 다시 해 본다 — 같은 것은 한 시간에 한 번만 남긴다
        return;
      }
    }
    this.holds.delete(slot.id);
    if (target && target.pid && target.byHand) await this.m.nudger.tidy(slot, st); // 손으로 띄운 claude: 정리해 줄 래퍼가 없다 — 깨우는 키(F24)가 먹게 (SPEC 10.3 · 실패해도 끈 것은 끈 것)
    this.inflight.set(slot.id, { jobId: job.id, prevPid: target ? target.pid : null, sessionId, at: t, deadline: t + RELAUNCH_WAIT_MS, retried: !!job.retry, job });
  }

  /** 켜기 · 탭이 없는 슬롯들: 작업 창에 새 탭 — 한 번에 · 슬롯 순서대로 (이미 떠 있는 창이면 끝에 붙는다 · SPEC 11)
   *  남은 의도는 지운다 — 새 탭이 종료 의도를 받아 바로 닫히거나 · 옛 재시작 의도로 메시지를 보내지 않게 · 띄우는 이유도 다시 적는다 (옛 「재부팅」이 남아 있으면 이어서 진행이 간다) */
  async openTabs(slots) {
    const ev = this.m.events;
    const list = [...slots].sort((a, b) => a.order - b.order);
    if (!this.cfg.dryRun) {
      // dry-run 은 의도를 쓰지도 지우지도 않는다 (이 파일 머리)
      for (const s of list) {
        const st = slotState(this.m.state, s.id);
        delete st.stopIntent;
        delete st.restartIntent;
        st.launchReason = 'start';
      }
      this.m.save();
    }
    try {
      const r = await this.m.launch(this.cfg, list);
      if (r.dryRun) for (const s of list) ev.append({ kind: 'restart', action: '켜기 (dry-run)', slot: s.id, text: '새 탭' });
    } catch (e) {
      for (const s of list) {
        this.starts.delete(s.id);
        ev.append({ kind: 'restart', level: 'warn', action: '켜기 실패', slot: s.id, text: String(e.code || 'error').slice(0, 40) });
      }
    }
  }

  /** 다시 떴는지 (같은 sessionId 로 새 PID) · 2분 넘으면 경고하고 한 번 더 · 그래도 안 되면 확인 필요
   *  다시 뜬 뒤 사용자가 곧바로 끝낸 것도 다시 뜬 것이다 (래퍼가 그 뒤에 띄웠다고 알렸고 · 의도는 쓰였고 · 래퍼가 끝났다고도 알렸고 · 지금은 꺼져 있다)
   *  — 띄웠다는 알림만으로는 아니다: 그 알림에 바로 점검이 도는데 세션 목록 파일은 1초쯤 뒤에 생긴다 (그때 끝내면 안 뜬 것을 못 잡는다 · 2026-11-29)
   *  — 놓치면 2분 뒤 「다시 시도」로 사용자가 끝낸 세션을 또 띄운다 (점검 사이 15초 안에 끝내면 떠 있는 것을 못 본다 · FINDINGS 10.33) */
  checkInflight(snap) {
    const t = this.now();
    for (const [id, f] of this.inflight) {
      const st = slotState(this.m.state, id);
      const v = snap.slots.find((x) => x.id === id);
      const up = v && v.running && v.wrapper && st.claudePid && st.claudePid !== f.prevPid && !st.restartIntent;
      const cameAndWent = !st.restartIntent && !st.claudePid && !(v && v.running) && !!st.lastLaunch && st.lastLaunch.at >= f.at;
      if (up || cameAndWent) {
        this.inflight.delete(id);
        st.needsCheck = false;
        continue;
      }
      if (t < f.deadline) continue;
      this.inflight.delete(id);
      if (!v || v.parked) continue; // 다시 띄우는 사이에 끄거나 뺐다 — 또 띄우지 않는다 (리뷰 2026-12-22)
      if (!f.retried) {
        this.m.events.append({ kind: 'restart', level: 'warn', action: '다시 시도', slot: id, text: '응답 없음 2분' });
        this.enqueue({ ...f.job, when: 'now', user: true, retry: true });
      } else {
        Object.assign(st, { needsCheck: true, checkWhy: null });
        this.m.events.append({ kind: 'restart', level: 'warn', action: '확인 필요', slot: id, text: '다시 뜨지 않음' });
      }
    }
  }

  pendingOf = (slotId) => this.queue.find((q) => q.slot === slotId) || null;
}

module.exports = { Restarter };
