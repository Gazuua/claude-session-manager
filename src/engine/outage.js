'use strict';
/* API 장애 묶기 (SPEC 14.12 · 사용자 승인 2026-11-28): 여러 세션이 한꺼번에 막히면 세션마다 알리지 않고 하나로
 * - 신호: 기록의 API 오류 줄(과부하 overloaded · 서버 오류 server_error — Claude Code 가 다시 해 보다 그만둔 것) · 멈춘 듯(응답 없음)
 * - 10분 안에 서로 다른 세션 둘 이상 → 「API 장애 같음」 경고 한 번 · 그 뒤 신호는 그 장애에 넣고 따로 알리지 않는다
 * - 세션 하나만이면 그 세션 것으로 (오류 = 「API 오류」 · 응답 없음 = 멈춘 세션이 알린다)
 * - 끝: 10분 동안 새 신호가 없고 그 장애의 세션 중 응답 없음으로 멈춘 것이 없으면 「API 장애 끝」 (걸린 시간)
 * 값은 오류 종류 · 시각 · 슬롯만 (대화 내용 아님) */
const { dur } = require('../lib/format.js');

const ERRORS = { overloaded: '과부하', server_error: '서버 오류' };
const WHY = { ...ERRORS, stall: '응답 없음' };
const WINDOW_MS = 10 * 60_000;
const QUIET_MS = 10 * 60_000;

class OutageWatch {
  /** m: 감시(monitor) — events · now */
  constructor(m) {
    this.m = m;
    this.recent = []; // { slot, why, t } — 10분 안의 신호
    this.ep = null; // 지금 장애 { since, lastAt, slots: Set, why: Set }
  }

  /** 신호 하나 → 장애에 넣었으면 true (부른 쪽은 따로 알리지 않는다) */
  note(slot, why, t = this.m.now()) {
    this.recent = this.recent.filter((r) => t - r.t < WINDOW_MS);
    this.recent.push({ slot, why, t });
    if (this.ep) {
      this.ep.slots.add(slot);
      this.ep.why.add(why);
      this.ep.lastAt = t;
      return true;
    }
    const slots = new Set(this.recent.map((r) => r.slot));
    if (slots.size < 2) return false;
    this.ep = { since: Math.min(...this.recent.map((r) => r.t)), lastAt: t, slots, why: new Set(this.recent.map((r) => r.why)) };
    this.m.events.append({ kind: 'system', level: 'warn', action: 'API 장애 같음', text: this.text() });
    return true;
  }

  /** 기록의 API 오류 (records.js) — 묶지 않을 오류 종류면 false */
  onError(slot, r) {
    if (!ERRORS[r.error]) return false;
    if (!this.note(slot, r.error)) this.m.events.append({ kind: 'system', level: 'warn', action: 'API 오류', slot, text: ERRORS[r.error] });
    return true;
  }

  text() {
    const e = this.ep;
    return `세션 ${e.slots.size}개 · ${[...e.why].map((w) => WHY[w] || w).join(' · ')}`;
  }

  /** 점검마다 (멈춘 세션 판단 뒤): 끝났는지 — views = 화면 줄 (stall 표시가 붙은 것) */
  tick(views, t) {
    const e = this.ep;
    if (!e || t - e.lastAt < QUIET_MS) return;
    if (views.some((v) => e.slots.has(v.id) && v.stall && v.stall.kind === 'reply')) return;
    this.m.events.append({ kind: 'system', action: 'API 장애 끝', text: `${dur(e.lastAt - e.since)} · 세션 ${e.slots.size}개` });
    this.ep = null;
    this.recent = [];
  }

  /** 화면 (세션 화면 맨 위 카드) */
  view() {
    const e = this.ep;
    return e ? { since: e.since, slots: e.slots.size, why: [...e.why].map((w) => WHY[w] || w) } : null;
  }
}

module.exports = { OutageWatch, OUTAGE_ERRORS: Object.keys(ERRORS) };
