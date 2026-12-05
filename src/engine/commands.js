'use strict';
/* 작업 명령: 작업 재개 · 마치고 중단 · 즉시 중단 (사용자 요청 2026-11-12 · SPEC 18.1)
 * 그 탭에 정해진 글 + Enter, 또는 Esc — 콘솔에 넣는 것은 win/console-input.js (대상 탭 확인 뒤 · 셸 탭이면 셸 · 래퍼 탭이면 래퍼)
 * 재개 = 쉬는 중(셸만 도는 것 포함) · 마치고 중단 = 응답 중 · 즉시 중단 = 응답 중 또는 답 대기(질문 창을 닫고 멈춤) */
const { verifyTab } = require('../win/console-input.js');
const { limitOver, acctOf } = require('../lib/limits.js');
const { scopeSlots, scopeError } = require('../slots.js');

const CMDS = {
  resume: { label: '작업 재개', ok: (v) => !v.busy || v.shell != null, input: (cfg) => ({ text: cfg.commandPrompts.resume, enter: true }) },
  finish: { label: '작업 마치고 중단', ok: (v) => v.busy && v.shell == null && !v.ask, input: (cfg) => ({ text: cfg.commandPrompts.finish, enter: true }) },
  stop: { label: '작업 즉시 중단', ok: (v) => v.busy && v.shell == null, input: () => ({ esc: true }) },
};
/** 한도로 멈춘 세션: 그 한도가 걸려 있는 동안은 보내지 않는다 (또 한도 오류다) · 풀린 뒤에는 재개할 수 있다 (SPEC 7.7 · t = 지금 · acct = 계정의 지금 — lib/limits.js acctOf) */
const held = (v, t, acct) => (v.stopped && v.stopped.kind ? !limitOver(v.stopped, t, acct) : v.status === 'limit' || v.status === 'glimit');
/** 백그라운드로 넘어간 대화(v.bg · SPEC 10.5)에는 보내지 않는다 — 탭의 claude 가 세션 목록 화면일 수 있다 (거기 친 글은 새 백그라운드 세션이 된다 · FINDINGS 10.70) */
const commandable = (v, t, acct) => v.running && v.wrapper && !v.bg && !['check', 'off'].includes(v.status) && !held(v, t, acct);
/** 화면용: 지금 보낼 수 있는 명령 */
const cmdsFor = (v, t = Date.now(), acct = {}) => (commandable(v, t, acct) ? Object.keys(CMDS).filter((k) => CMDS[k].ok(v)) : []);

class Commands {
  /** m: 감시(monitor) — slots · state · cfg · events · now · procQuery · sendInputFn · tick · viewById · snap · kick */
  constructor(m) {
    this.m = m;
    this.inflight = new Set(); // 보내는 중인 「슬롯|명령」 — 끝날 때까지 같은 것은 받지 않는다
  }

  /** 세션 하나 — 지금 상태에서 보낼 수 있을 때만 · 대상 탭을 확인한 뒤 그 탭 콘솔에 입력
   *  같은 슬롯에 같은 명령을 보내는 중이면 받지 않는다 (409) — 두 요청(더블클릭 · 두 기기)이 같은 점검을 보고 둘 다 입력까지 갔다 (webcode#11 · 2026-12-02) */
  async send(id, cmd, opts) {
    if (!CMDS[cmd]) return { ok: false, status: 400, error: 'cmd' };
    const key = `${id}|${cmd}`;
    if (this.inflight.has(key)) return { ok: false, status: 409, error: '보내는 중' };
    this.inflight.add(key);
    try {
      return await this.sendOne(id, cmd, opts);
    } finally {
      this.inflight.delete(key);
    }
  }

  async sendOne(id, cmd, { fresh = true } = {}) {
    const m = this.m;
    const c = CMDS[cmd];
    const slot = m.slots.find((s) => s.id === id);
    if (!slot) return { ok: false, status: 404, error: 'slot' };
    // 마지막 점검은 최대 tickSec 전이다 → 그 자리에서 다시 보고 정한다 (응답 중 · 쉼이 그새 바뀜 · FINDINGS 10.25)
    if (fresh) await m.tick();
    const v = m.viewById(id);
    if (!v) return { ok: false, status: 404, error: 'slot' };
    if (!commandable(v, m.now(), acctOf(m.state)) || !c.ok(v)) return { ok: false, status: 409, error: '상태 바뀜' };
    const r = await verifyTab({ slot, st: m.state.slots[id], query: m.procQuery });
    if (!r.ok) {
      m.events.append({ kind: 'restart', level: 'warn', action: `${c.label} 안 함`, slot: id, text: r.why });
      return { ok: false, status: 409, error: r.why };
    }
    if (m.cfg.dryRun) {
      m.events.append({ kind: 'restart', action: `${c.label} (dry-run)`, slot: id });
      return { ok: true, dryRun: true };
    }
    try {
      await m.sendInputFn(r.pid, c.input(m.cfg));
    } catch (e) {
      m.events.append({ kind: 'restart', level: 'warn', action: `${c.label} 실패`, slot: id, text: String(e.code || 'error').slice(0, 40) });
      return { ok: false, status: 500, error: 'input' };
    }
    m.events.append({ kind: 'restart', action: c.label, slot: id });
    m.kick();
    return { ok: true };
  }

  /** 전체 — 한 번 다시 보고, 지금 보낼 수 있는 세션에만 한꺼번에 (세션마다 1초쯤 걸려 차례로 하면 8개에 10초 · 2026-11-29) */
  /** group = 범위 (없으면 전체 · 묶음 이름 · { ids } 고른 세션들 — slots.js scopeSlots · SPEC 12.7 · 12.8) */
  async sendAll(cmd, { group } = {}) {
    const m = this.m;
    if (!CMDS[cmd]) return { ok: false, status: 400, error: 'cmd' };
    const pool = scopeSlots(m.slots, group);
    if (!pool) return { ok: false, status: 404, error: scopeError(group) };
    const inScope = new Set(pool.map((s) => s.id));
    await m.tick();
    const targets = (m.snap ? m.snap.slots : []).filter((v) => (v.cmds || []).includes(cmd) && inScope.has(v.id));
    if (!targets.length) return { ok: false, status: 409, error: '보낼 세션 없음' };
    const res = await Promise.all(targets.map((v) => this.send(v.id, cmd, { fresh: false }).catch(() => ({ ok: false }))));
    const pick = (ok) => targets.filter((_, i) => !!res[i].ok === ok).map((v) => v.id);
    return { ok: true, done: pick(true), failed: pick(false) };
  }
}

module.exports = { Commands, cmdsFor, acctOf }; // acctOf: 감시가 화면용 명령을 셀 때 (lib/limits.js)
