'use strict';
/* 켜기 · 끄기 (SPEC 12.4 · 2026-11-26 탭 순서): 세션 하나 · 전체(묶음) — 끄기는 claude 만 끄고 탭은 그 자리에 둔다
 * 꺼 둠 (slots.json 의 parked): 대시보드에서 끈 세션 — 켜기 전까지 재부팅 · 배치 · 빠진 세션 띄우기로도 claude 를 띄우지 않는다
 * 끄기 전 확인은 win/kill.js (verifyEnd) · 끄기는 감시가 받은 함수 (monitor.js killFn · 백그라운드로 넘어간 대화는 bgStopFn 으로 멈춘다 — SPEC 10.5) · 띄우는 일은 재시작기가 다음 점검에서 (restarter.js start)
 * slot-actions.js 에서 나눔 (파일 하나 500줄 · 리뷰 2026-12-02) — 빼기(세션도 종료)가 stopAndClose 를 · 재시작이 ifStillIdle 을 같이 쓴다 */
const { newSessionId } = require('../claude/launchspec.js');
const { verifyEnd } = require('../win/kill.js');
const { slotState } = require('./state.js');
const { COMPACT_WATCH_MS } = require('./live.js');
const { settled } = require('./when.js');
const { saveSlots, withParked, scopeSlots, scopeLabel, scopeError } = require('../slots.js');

const OFF_TRIES = 3; // 끄기 전 압축 뒤의 끄기가 안 될 때 더 해 보는 횟수 (프로세스 조회 실패는 잠깐이다) · 간격
const OFF_RETRY_MS = 3000;
const CLOSE_WAIT_MS = 15_000; // 끄기 · 빼기 뒤 탭이 닫히기를 기다리는 시간 — 그동안의 켜기는 받지 않는다 (닫히는 탭과 새 탭이 엇갈리지 않게)

/** 끝낼 대상 확인 (win/kill.js verifyEnd): 탭의 claude · 백그라운드로 넘어간 대화면 그 작업 */
const endTarget = (m, slot, st, v) => verifyEnd({ cfg: m.cfg, slot, st, bg: v.bg, entry: m.lastBySlot && m.lastBySlot.get(slot.id), query: m.procQuery, readSession: m.readSession });
/** 끝낸다 — 작업을 먼저 멈추고 (대화가 기록에 남는다) 탭의 claude 를 끈다 · 손으로 띄운 claude 면 그 탭의 터미널 모드를 되돌린다 (SPEC 10.3) */
async function endNow(m, target, slot, st) {
  if (target.job) await m.bgStopFn(target.job);
  if (target.pid) await m.killFn(target.pid);
  if (target.pid && target.byHand && m.nudger) await m.nudger.tidy(slot, st);
}

/** 꺼 둠을 적거나 푼다 (slots.json) */
const park = (m, id, on) => {
  m.slots = saveSlots(m.cfg, m.slots.map((s) => (s.id === id ? withParked(s, on) : s)));
};

/** 쉬는 줄 알고 연 확인 창에서 온 것 (idleSeen · 화면 actions.js idleRun · webcode#0): 한 번 더 점검해 그새 일을 시작했으면 하지 않는다
 *  → 409 busy (화면이 경고를 붙여 다시 묻는다) · 아니면 run() — 마지막 점검은 최대 tickSec 전이다 (commands.js 와 같다) */
async function ifStillIdle(m, id, run) {
  await m.look();
  const v = m.viewById(id);
  if (v && v.busy) return { ok: false, status: 409, error: 'busy' };
  return run();
}

/** 세션 끄고 탭 닫기 (빼기 · 세션도 종료): 종료 의도를 남기고 그 claude 만 끈다 (대상 확인 뒤 · win/kill.js) → 래퍼가 의도를 받아 탭이 닫힌다
 *  claude 가 꺼져 있으면 기다리던 래퍼가 묻다가 받는다 · 평소 프롬프트의 셸 탭은 부른 쪽이 깨운다 (nudger.poke)
 *  dry-run · 탭이 없으면 아무것도 하지 않는다 · 못 껐으면 종료 의도도 거둔다 (남겨 두면 나중에 그 탭이 엉뚱하게 닫힌다)
 *  m: 감시 — cfg · now · events · procQuery · readSession · killFn · bgStopFn · lastBySlot
 *  @returns {Promise<{ok: true, stopped: boolean} | {ok: false, status: number, error: string}>} */
async function stopAndClose(m, slot, v, st, { kind, failAction }) {
  if (!v || !v.tab || m.cfg.dryRun) return { ok: true, stopped: false };
  st.stopIntent = { requestedAt: m.now() };
  if (v.running) {
    const target = await endTarget(m, slot, st, v);
    if (!target.ok) {
      delete st.stopIntent;
      return { ok: false, status: 409, error: target.why };
    }
    try {
      await endNow(m, target, slot, st);
    } catch (e) {
      delete st.stopIntent;
      m.events.append({ kind, level: 'warn', action: failAction, slot: slot.id, text: String(e.code || 'error').slice(0, 40) });
      return { ok: false, status: 500, error: 'kill' };
    }
  }
  return { ok: true, stopped: true };
}

class SlotPower {
  /** m: 감시(monitor) — cfg · slots(바꾸면 다시 넣는다) · state · events · now · save · kick · wake · look · viewById · procQuery · readSession · killFn · bgStopFn · lastBySlot · restarter · live(끄기 전 압축) · nudger(손으로 띄운 claude 를 끈 탭 정리) */
  constructor(m) {
    this.m = m;
  }

  /** 끄기 전 압축이 끝난 세션을 끈다 (점검마다 · restarter.js tick · SPEC 8.3): 압축이 끝나면(흔적 · 할 것 없음 · 실패 · 취소 · 기한 — 어느 것이든 compactWatch 가 지워진다)
   *  그새 새 일을 시작했으면 쉴 때까지 기다린다 (말없이 끊지 않는다) · 끄기가 안 되면 몇 번 더 해 보고 꺼 둠을 푼다 — 떠 있는 세션을 꺼 둔 것으로 남기지 않게 (리뷰 2026-12-22) */
  async offAfter(v, t) {
    const m = this.m;
    const st = m.state.slots[v.id];
    const o = st && st.offAfterCompact;
    if (!o || st.compactWatch) return;
    if (!settled(v, t)) {
      if (!v.busy) m.wake(OFF_RETRY_MS);
      return;
    }
    if (o.next && t < o.next) return;
    const r = await this.off(v.id, { afterCompact: true });
    if (r.ok) return;
    o.tries = (o.tries || 0) + 1;
    if (o.tries <= OFF_TRIES) {
      o.next = t + OFF_RETRY_MS;
      st.offAfterCompact = o;
      m.wake(OFF_RETRY_MS);
      return;
    }
    delete st.offAfterCompact;
    park(m, v.id, false);
    m.events.append({ kind: 'restart', level: 'warn', action: '끄기 안 됨', slot: v.id, text: String(r.error || '').slice(0, 40) });
    m.save();
  }

  /** 끄기 (SPEC 12.4 · 2026-11-26 탭 순서): claude 만 끈다 · 탭은 그 자리에 평소 프롬프트로 남는다 (닫으면 다시 켤 때 창 맨 끝에 붙는다)
   *  목록에는 남는다 (꺼 둠) — 켜기 전까지 재부팅 · 배치 · 빠진 세션 띄우기로도 claude 는 뜨지 않는다 (탭 자리는 연다)
   *  작업 중이어도 끈다 (확인 창이 알린다 · 재시작과 같다) · 기존 탭은 끄지 않는다
   *  보호 슬롯도 하나씩은 끌 수 있다 (2026-11-25 — 보호는 「뺄 수 없다」뿐이다 · 켜기로 되돌린다) · 전체 끄기는 보호 슬롯을 뺀다 (offAll)
   *  idleSeen: 쉬는 줄 알고 연 확인 창 — 그새 일을 시작했으면 끄지 않는다 (409 busy · ifStillIdle) */
  async off(id, { log = true, idleSeen = false, afterCompact = false } = {}) {
    if (idleSeen) return ifStillIdle(this.m, id, () => this.off(id, { log }));
    const m = this.m;
    const slot = m.slots.find((s) => s.id === id);
    if (!slot) return { ok: false, status: 404, error: 'slot' };
    const v = m.viewById(id);
    if (v && v.running && !v.wrapper) return { ok: false, status: 409, error: 'legacy' };
    const st = slotState(m.state, id);
    let target = null;
    if (v && v.running && !m.cfg.dryRun) {
      target = await endTarget(m, slot, st, v);
      if (!target.ok) return { ok: false, status: 409, error: target.why };
    }
    // 문맥이 크면 먼저 압축하고 끈다 (SPEC 8.3 · 사용자 요청 2026-12-03 「세션 종료 전 압축」 — 다음에 켤 때 작은 문맥에서 시작한다 · 식은 캐시로 큰 문맥을 다시 읽지 않게)
    //   꺼 둠은 바로 적는다 (그사이 아무것도 띄우지 않게) · 압축이 끝나면(흔적 · 실패 · 취소 · 기한) 재시작기가 이것을 다시 불러 끈다 (afterCompact)
    if (target && !afterCompact && m.restarter.compactFirst(v)) {
      m.restarter.drop(id);
      delete st.restartIntent;
      delete st.preCompact;
      let r;
      try {
        r = await m.live.type(slot, st, [{ text: '/compact' }]);
      } catch (e) {
        r = { ok: false, why: String(e.code || 'error') };
      }
      if (r.ok) {
        st.compactWatch = { since: m.now(), deadline: m.now() + COMPACT_WATCH_MS };
        st.offAfterCompact = { at: m.now() };
        if (!slot.parked) park(m, id, true);
        if (log) m.events.append({ kind: 'restart', action: '끄기 전 압축', slot: id, text: `문맥 ${Math.round(v.actual.ctx / 1000)}k` });
        m.save();
        m.kick();
        return { ok: true, stopped: false, compacting: true };
      }
      // 못 넣었으면 그냥 끈다
    }
    // 예약해 둔 것은 끄기 전에 거둔다 (재시작 · 켜기 · 전환 전 압축 · 다시 뜨기 확인) — 끈 claude 를 래퍼가 다시 띄우지 않게 · 다음에 켤 때 그때의 목표로 뜬다
    m.restarter.drop(id);
    delete st.offAfterCompact;
    delete st.liveApply; // 넣은 명령의 확인을 거둔다 — 끈 세션을 「확인 안 됨」으로 다시 띄우지 않게 (SPEC 8.3)
    delete st.restartIntent;
    delete st.preCompact;
    st.compactWatch = null;
    st.needsCheck = false;
    // 꺼 둠을 먼저 적는다 — 끄는 사이에 오는 탭(재부팅 · 배치 직후)도 claude 를 띄우지 않고 기다린다 (실행 계획 · launchplan.js)
    const wasParked = !!slot.parked;
    if (!wasParked) park(m, id, true);
    let stopped = false;
    if (target) {
      st.offIntent = { requestedAt: m.now() }; // 끄기로 끈 것 — 「바로 끝남」이 아니다 (wrappers.js) · 의도는 남기지 않는다 → 래퍼는 평소 프롬프트(래퍼 탭은 「세션 종료됨」)
      try {
        await endNow(m, target, slot, st);
        stopped = true;
      } catch (e) {
        delete st.offIntent;
        if (!wasParked) park(m, id, false);
        const why = String(e.code || 'error').slice(0, 40);
        if (!afterCompact) m.events.append({ kind: 'restart', level: 'warn', action: '끄기 실패', slot: id, text: why }); // 압축 뒤의 끄기는 offAfter 가 더 해 보고 알린다
        m.save();
        return { ok: false, status: 500, error: afterCompact ? why : 'kill' };
      }
    }
    if (log) m.events.append({ kind: 'restart', action: '끄기', slot: id, text: m.cfg.dryRun && v && v.running ? 'dry-run' : '' });
    m.save();
    m.kick();
    return { ok: true, stopped };
  }

  /** group = 범위 (없으면 전체 · 묶음 이름 · { ids } 고른 세션들 — slots.js scopeSlots · 전체 켜기도 같다)
   *  전체 끄기 (SPEC 12.4): 끌 수 있는 세션을 모두 끈다 — 보호 슬롯 · 기존 탭 · 이미 꺼 둔 것(닫을 탭도 없음)은 빼고 · 작업 중이어도 끈다 (확인 창이 알린다)
   *  한꺼번에 한다 (대상 확인 · 끄기가 세션마다 1초쯤이라 하나씩 하면 오래 걸린다) · 로그는 한 줄 · 안 된 것은 슬롯마다 경고
   *  idleSeen: 모두 쉬는 줄 알고 연 확인 창 — 다시 보고 그새 일을 시작한 대상이 있으면 아무것도 끄지 않는다 (409 busy · ifStillIdle 과 같다) */
  async offAll({ group, idleSeen = false } = {}) {
    const m = this.m;
    if (idleSeen) await m.look();
    const pool = scopeSlots(m.slots, group);
    if (!pool) return { ok: false, status: 404, error: scopeError(group) };
    const targets = pool.filter((s) => {
      const v = m.viewById(s.id);
      return v && !v.offing && !s.protected && !(v.running && !v.wrapper) && (v.running || !s.parked); // 끄는 중(먼저 압축)이면 그대로 둔다 (또 끄면 압축을 끊는다) · 떠 있는 것 · 꺼졌는데 꺼 둔 것은 아닌 것 (오는 중인 탭 포함)
    });
    if (idleSeen && targets.some((s) => m.viewById(s.id).busy)) return { ok: false, status: 409, error: 'busy' };
    const results = await Promise.all(targets.map((s) => this.off(s.id, { log: false }).catch((e) => ({ ok: false, error: String((e && e.code) || 'error') }))));
    const done = targets.filter((_, i) => results[i].ok);
    const failed = targets.map((s, i) => ({ id: s.id, error: results[i].error })).filter((_, i) => !results[i].ok);
    if (done.length) m.events.append({ kind: 'restart', action: `${scopeLabel(group)} 끄기`, text: `${done.map((s) => s.title).join(' ')}${m.cfg.dryRun ? ' · dry-run' : ''}` });
    for (const f of failed) m.events.append({ kind: 'restart', level: 'warn', action: '끄기 안 됨', slot: f.id, text: String(f.error || '').slice(0, 40) });
    return { ok: true, done: done.map((s) => s.id), failed };
  }

  /** 전체 켜기 (SPEC 12.4): 꺼진 세션을 모두 켠다 (꺼 둔 것도 푼다) · 같은 대화로 — 탭이 없는 것들은 재시작기가 슬롯 순서대로 한 번에 띄운다 · 로그는 한 줄 */
  onAll({ group } = {}) {
    const m = this.m;
    const pool = scopeSlots(m.slots, group);
    if (!pool) return { ok: false, status: 404, error: scopeError(group) };
    const done = [];
    const failed = [];
    for (const s of pool) {
      const v = m.viewById(s.id);
      if (!v || (v.running && !v.offing) || m.restarter.startingOf(s.id)) continue; // 끄는 중(먼저 압축)인 것은 끄기를 거둔다
      const r = this.on(s.id, { log: false });
      if (r.ok) done.push(s);
      else failed.push({ id: s.id, error: r.error });
    }
    if (done.length) m.events.append({ kind: 'restart', action: `${scopeLabel(group)} 켜기`, text: done.map((s) => s.title).join(' ') });
    for (const f of failed) m.events.append({ kind: 'restart', level: 'warn', action: '켜기 안 됨', slot: f.id, text: String(f.error || '').slice(0, 40) });
    return { ok: true, done: done.map((s) => s.id), failed };
  }

  /** 켜기 (SPEC 12.4): 꺼진 세션을 띄운다 · 꺼 둔 것이면 푼다
   *  띄우는 일은 재시작기가 다음 점검에서 한다 — 그때의 탭 유무로 정한다 (탭이 없으면 작업 창에 새 탭 · 있으면 그 탭에서 · restarter.js)
   *  newConversation: 지난 대화를 잇지 않고 새 대화로 (아는 ID · 기록 없음 → --session-id · SPEC 6.4) */
  on(id, { newConversation = false, log = true } = {}) {
    const m = this.m;
    const slot = m.slots.find((s) => s.id === id);
    if (!slot) return { ok: false, status: 404, error: 'slot' };
    const v = m.viewById(id);
    if (!v) return { ok: false, status: 409, error: 'starting' }; // 첫 점검 전
    if (v.running && slotState(m.state, id).offAfterCompact) {
      // 끄기 전 압축 중에 다시 켬 → 끄기를 거둔다 (압축은 그대로 끝난다 · SPEC 8.3)
      delete slotState(m.state, id).offAfterCompact;
      park(m, id, false);
      if (log) m.events.append({ kind: 'restart', action: '켜기', slot: id, text: '끄기 거둠' });
      m.save();
      return { ok: true };
    }
    if (v.running) return { ok: false, status: 409, error: 'running' };
    // 띄우는 중 (켜기를 눌렀거나 다른 길로 탭을 띄웠다): 또 띄우면 탭이 둘이 된다 · 새 대화로 켜기는 이미 옛 대화로 뜨는 중이라 받지 않는다 (코드 리뷰 2026-11-26)
    const st = slotState(m.state, id);
    if (m.restarter.startingOf(id)) {
      if (newConversation) return { ok: false, status: 409, error: 'starting' };
      // 오는 중인 탭이 꺼 둔 슬롯의 것이면 (재부팅 · 배치 직후) 꺼 둠만 푼다 → 그 탭이 닿으면 그대로 뜬다 (탭을 하나 더 띄우지 않는다)
      if (!slot.parked) return { ok: true, already: true };
      park(m, id, false);
      if (log) m.events.append({ kind: 'restart', action: '켜기', slot: id, text: '' });
      m.save();
      return { ok: true };
    }
    delete st.offIntent;
    delete st.offAfterCompact; // 끄기 전 압축 중에 스스로 끝난 세션 — 남겨 두면 새로 뜬 것을 끈다
    st.compactWatch = null;
    if (st.stopIntent) {
      // 닫는 중인 탭 (탭 다시 만들기 등): 조금 기다리게 한다 · 오래 남은 종료 의도는 닫히지 않은 탭이다 (그 탭에서 다른 프로그램이 도는 중) → 거두고 그 탭에서 띄운다
      if (v.tab && m.now() - st.stopIntent.requestedAt < CLOSE_WAIT_MS) return { ok: false, status: 409, error: 'closing' };
      delete st.stopIntent;
    }
    if (slot.parked) park(m, id, false);
    if (newConversation) st.sessionId = newSessionId();
    st.needsCheck = false;
    m.restarter.start(id);
    if (log) m.events.append({ kind: 'restart', action: '켜기', slot: id, text: newConversation ? '새 대화' : '' });
    m.save();
    m.kick();
    return { ok: true };
  }
}

module.exports = { SlotPower, ifStillIdle, stopAndClose };
