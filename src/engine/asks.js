'use strict';
/* 답 대기 (세션 목록 status "waiting" · 질문 · 선택 창 · 입력 요청 · FINDINGS 10.23 · SPEC 14.2)
 * 이유(waitingFor)는 Claude Code 가 정한 이름표다 (대화 내용 아님) */

const ASK_LABEL = { 'input needed': '입력 요청', 'dialog open': '선택 창', 'goal proposal': '목표 제안', 'sandbox request': '샌드박스 허용', 'worker request': '작업자 요청' };
const askLabel = (w) => (typeof w === 'string' && w ? ASK_LABEL[w] || w.replace(/[^\w .-]/g, '').slice(0, 24) : '답 대기');

/** 화면용: 답 대기면 { reason } · 아니면 null */
const askView = (ent) => (ent && ent.statusRaw === 'waiting' ? { reason: askLabel(ent.waitingFor) } : null);

class AskWatch {
  /** m: 감시(monitor) — slots · events */
  constructor(m) {
    this.m = m;
    this.state = new Map(); // slot → { pid, reason, since }
  }

  /** 점검마다: 답 대기로 들어갈 때(또는 이유가 바뀔 때) 한 번 로그 */
  watch(bySlot, t) {
    for (const slot of this.m.slots) {
      const e = bySlot.get(slot.id);
      const was = this.state.get(slot.id);
      if (e && e.statusRaw === 'waiting') {
        const reason = askLabel(e.waitingFor);
        if (!was || was.pid !== e.pid || was.reason !== reason) {
          this.state.set(slot.id, { pid: e.pid, reason, since: t });
          this.m.events.append({ kind: 'system', action: '답 대기', slot: slot.id, text: reason });
        }
      } else if (was) this.state.delete(slot.id);
    }
  }
}

module.exports = { AskWatch, askView };
