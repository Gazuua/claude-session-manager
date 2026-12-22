'use strict';
/* 답 대기 (세션 목록 status "waiting" · 질문 · 선택 창 · 입력 요청 · FINDINGS 10.23 · SPEC 14.2)
 * 이유(waitingFor)는 Claude Code 가 정한 이름표다 (대화 내용 아님) */

const ASK_LABEL = { 'input needed': '입력 요청', 'permission prompt': '권한 요청', 'dialog open': '선택 창', 'goal proposal': '목표 제안', 'sandbox request': '샌드박스 허용', 'worker request': '작업자 요청' };
const askLabel = (w) => (typeof w === 'string' && w ? ASK_LABEL[w] || w.replace(/[^\w .-]/g, '').slice(0, 24) : '답 대기');

/** 화면용: 답 대기면 { reason } · 아니면 null */
const askView = (ent) => (ent && ent.statusRaw === 'waiting' ? { reason: askLabel(ent.waitingFor) } : null);

const RETELL_MS = 60_000; // 데몬이 다시 떴을 때: 이보다 새 질문은 앞 데몬이 알림을 보내기 전일 수 있다 (askDelaySec) → 다시 남긴다

class AskWatch {
  /** m: 감시(monitor) — slots · events · state(본 질문 state.asks — 데몬이 다시 떠도 같은 질문을 로그 · 알림에 또 남기지 않게 · 2026-12-22 리뷰) */
  constructor(m) {
    this.m = m;
    const saved = m.state && m.state.asks;
    this.state = new Map(saved && typeof saved === 'object' ? Object.entries(saved) : []); // slot → { pid, reason, since }
    this.first = true;
  }

  /** 점검마다: 답 대기로 들어갈 때(또는 이유가 바뀔 때) 한 번 로그 */
  watch(bySlot, t) {
    for (const slot of this.m.slots) {
      const e = bySlot.get(slot.id);
      const was = this.state.get(slot.id);
      if (e && e.statusRaw === 'waiting') {
        const reason = askLabel(e.waitingFor);
        if (!was || was.pid !== e.pid || was.reason !== reason || (this.first && t - was.since < RETELL_MS)) {
          this.state.set(slot.id, { pid: e.pid, reason, since: t });
          this.m.events.append({ kind: 'system', action: '답 대기', slot: slot.id, text: reason });
        }
      } else if (was) this.state.delete(slot.id);
    }
    this.first = false;
    this.m.state.asks = Object.fromEntries(this.state);
  }
}

module.exports = { AskWatch, askView };
