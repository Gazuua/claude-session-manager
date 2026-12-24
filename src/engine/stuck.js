'use strict';
/* 뜨다가 멈춘 claude (SPEC 8 절차 5 · FINDINGS 10.78): 래퍼가 띄운 claude 는 살아 있는데 세션 목록에 안 나타난다
 *   = 뜨기 전에 묻는 창(폴더 신뢰 · 로그인)이 답을 기다린다
 * - 다시 시도해도 소용없다 (깨우는 키는 그 창에 안 들어가고 · 다시 띄워도 또 묻는다) → 2분씩 기다리지 않고 바로 「확인 필요」 + 까닭
 * - 답은 사용자가 그 탭에서 한다 (데몬이 대신 신뢰하지 않는다) · 답해서 뜨면 표시는 풀린다 (wrappers.js observe)
 * - 떠 있던 claude 가 끝나는 사이(목록에서 먼저 빠진다)를 멈춘 것으로 보지 않게, 안 보이기 시작한 때부터 센다 */
const { slotPath } = require('../slots.js');
const { asksTrust } = require('../claude/trust.js');

const STUCK_MS = 30_000; // 보통은 5초 안에 나타난다
const TEXT = { trust: '탭에서 폴더 신뢰 답 대기', prompt: '탭에서 답 대기' };

class StuckWatch {
  constructor(monitor) {
    this.m = monitor;
    this.unseen = new Map(); // slot → 안 보이기 시작한 때 { pid, at }
  }

  /** 점검마다 (재시작기보다 먼저 · monitor.js) */
  check(snap) {
    const { m } = this;
    const t = m.now();
    for (const v of snap.slots) {
      const st = m.state.slots[v.id]; // 없으면 만들지 않는다 (바뀐 것 없이 상태 파일을 다시 쓰게 된다)
      if (!st || v.running || v.parked || !st.claudePid || st.byHand || !st.wrapperPid || !st.wrapperStart) {
        this.unseen.delete(v.id);
        continue;
      }
      const u = this.unseen.get(v.id);
      if (!u || u.pid !== st.claudePid) {
        this.unseen.set(v.id, { pid: st.claudePid, at: t });
        continue;
      }
      if (t - u.at < STUCK_MS || (st.needsCheck && st.checkWhy)) continue;
      const f = m.restarter.inflight.get(v.id);
      if (f && f.prevPid === st.claudePid) continue; // 끄라고 한 옛 claude 가 아직 끝나지 않았다 (checkInflight 가 본다)
      m.restarter.drop(v.id);
      delete st.restartIntent; // 남겨 두면 나중에 사용자가 claude 를 끝냈을 때 또 띄운다
      st.needsCheck = true;
      st.checkWhy = this.why(v.id);
      m.events.append({ kind: 'restart', level: 'warn', action: '확인 필요', slot: v.id, text: TEXT[st.checkWhy] });
      m.save();
    }
  }

  why(slotId) {
    const { m } = this;
    const slot = m.slots.find((s) => s.id === slotId);
    try {
      return slot && asksTrust(m.cfg.claudeHome, slotPath(m.cfg, slot)) ? 'trust' : 'prompt';
    } catch {
      return 'prompt'; // 까닭을 적는 데만 쓴다
    }
  }
}

module.exports = { StuckWatch };
