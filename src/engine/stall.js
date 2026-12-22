'use strict';
/* 멈춘 세션 (SPEC 14.10 · 사용자 승인 2026-11-28): 「작업 중」인데 기록이 오래 안 늘어나는 세션
 * - 움직임 = 기록 파일이 마지막으로 바뀐 때 · 그 세션의 부속 에이전트 기록(<세션>/subagents) · 상태가 바뀐 때 · 그 claude 가 뜬 때 중 가장 늦은 것
 *   (뜬 때: 막 다시 뜬 세션은 뜬 지보다 오래 멈춰 있을 수 없다 — 막 생긴 세션 파일은 상태 값이 없어 「작업 중」으로 읽히는데 기록은 옛것이다 · FINDINGS 10.53)
 * - 무엇을 기다리나 (기록의 마지막 응답 줄로): 도구 호출로 끝났고 그 뒤로 쓴 것이 없음 = 도구 실행 · 아니면 응답 없음 (도구 결과 · 사용자 말 뒤)
 *   가르는 것은 요청 줄(api-request): 마지막 응답 뒤에 있으면 다음 응답을 기다리는 것 · 없으면 아직 도구가 돈다 (여러 개를 같이 부르면 결과가 하나씩 온다)
 *     전에는 「응답 뒤 5초 안에 파일이 그대로인가」로 봤는데 2.1.351 부터 도구가 시작되고 몇 초 뒤에 줄(call-started)이 하나 더 붙어 도는 도구를 응답 없음으로 봤다 (2026-12-22 리뷰) — 요청 줄이 없는 옛 기록만 그렇게 본다
 *   도구는 오래 도는 것이 있어서(Monitor 기다림 등) 기준을 따로 둔다 — 설정 stall.replyMinutes(15) · toolMinutes(60) · 0 = 끔
 * - 넘으면 화면 카드에 표시 + 로그 한 번 (경고 → 폰 알림 · PC 트레이) · 다시 움직이면 표시가 사라지고 다음에 또 멈추면 다시 알린다
 * - 셸(턴은 끝났고 백그라운드 셸만 돎) · 답 대기 · 꺼짐은 보지 않는다
 * 값은 기록의 시각 · 줄 종류만 (대화 내용 아님) */

const LOG_TEXT = { tool: '도구 실행', reply: '응답 없음' };

class StallWatch {
  /** m: 감시(monitor) — cfg · events · records(부속 에이전트 기록 시각) · outage(여러 세션이 같이 멈춤) · wokeAt(PC 가 잠에서 깬 때 — 잔 시간은 멈춘 시간이 아니다) */
  constructor(m) {
    this.m = m;
    this.told = new Map(); // slot id → 알린 움직임 시각 (같은 멈춤은 한 번만)
  }

  /** 기준 (분 → ms · 0 = 끔) */
  limits() {
    const s = this.m.cfg.stall || {};
    return { reply: (s.replyMinutes || 0) * 60_000, tool: (s.toolMinutes || 0) * 60_000 };
  }

  /** 그 세션의 부속 에이전트 기록 중 가장 늦게 바뀐 때 (멈춘 듯할 때만 본다) */
  subagentAt(sid) {
    const tr = sid && this.m.records.trackers.get(sid);
    return tr && typeof tr.subagentAt === 'function' ? tr.subagentAt() : 0;
  }

  /** 슬롯 하나 → { at: 마지막 움직임, kind, ms: 멈춘 시간 } | null
   *  v = 화면 줄 · cur = 기록의 지금 상태 (fileAt · tool · lastAt) · ent = 세션 목록 항목 */
  judge(v, cur, ent, t) {
    if (!ent || !cur || v.status !== 'busy') return null; // 셸 · 답 대기 · 한도 · 적용 대기는 다른 표시가 있다
    const lim = this.limits();
    const waits = typeof cur.asked === 'boolean' ? !cur.asked : !cur.fileAt || cur.fileAt - cur.lastAt < 5000;
    const kind = cur.tool && cur.lastAt && waits ? 'tool' : 'reply';
    const max = lim[kind];
    if (!max) return null;
    let at = Math.max(cur.fileAt || 0, ent.statusUpdatedAt || 0, ent.startedAt || 0, this.m.wokeAt || 0);
    if (t - at < max) return null;
    at = Math.max(at, this.subagentAt(ent.sessionId)); // 부속 에이전트가 일하는 중이면 멈춘 것이 아니다
    if (t - at < max) return null;
    return { at, kind, ms: t - at };
  }

  /** 점검마다 (화면 줄을 만든 뒤): 줄에 표시를 붙이고 · 새로 멈춘 것은 로그 */
  tick(views, rows, t) {
    const seen = new Set();
    views.forEach((v, i) => {
      const r = rows[i] || {};
      let s = null;
      try {
        s = this.judge(v, r.cur, r.ent, t);
      } catch {
        s = null;
      }
      v.stall = s ? { at: s.at, kind: s.kind } : null;
      if (!s) return;
      seen.add(v.id);
      if (this.told.get(v.id) === s.at) return;
      this.told.set(v.id, s.at);
      if (s.kind === 'reply' && this.m.outage && this.m.outage.note(v.id, 'stall', t)) return; // 여러 세션이 같이 멈춤 → 「API 장애 같음」 하나로 (outage.js)
      this.m.events.append({ kind: 'system', level: 'warn', action: '멈춘 듯', slot: v.id, text: `${LOG_TEXT[s.kind]} · ${Math.round(s.ms / 60_000)}분째 기록 없음` });
    });
    for (const id of [...this.told.keys()]) if (!seen.has(id)) this.told.delete(id); // 다시 움직였다 → 다음 멈춤은 또 알린다
  }
}

module.exports = { StallWatch };
