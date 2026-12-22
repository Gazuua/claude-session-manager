'use strict';
/* 사용량 (5시간 · 주간 한도 · 사용자 요청 2026-11-28 · SPEC 14.9)
 * statusline 이 남긴 rate_limits 파일을 점검마다 본다 (바뀌었을 때만 읽음 · claude/usage.js) → 화면은 모델 카드
 * 넘으면 로그 한 번 — 세션 한도(5시간) 90% · 주간 한도 80% — 한 주기(초기화 시각)에 한 번 · 데몬을 다시 띄워도 되풀이 안 함 (state.usageWarned)
 *   → 폰 알림 「사용량」 묶음 (engine/notify.js)
 * 파일은 세션마다 번갈아 쓴다 — 쉬던 세션은 제가 마지막으로 받은 옛 값을 지금 시각으로 쓴다 (statusline 이 다시 그려질 때 · FINDINGS 10.51)
 *   → 옛 값을 거른다 (mergeUsage): 값에 그 세션의 기록 시각이 있으면 더 늦게 받은 값 · 없으면(옛 statusline 스크립트) 같은 주기 안에서 큰 값
 *   초기화권은 초기화 시각을 그대로 둔 채 사용률을 내린다 — 큰 값만 믿으면 초기화 전 값이 남는다 (FINDINGS 10.66) */
const path = require('node:path');
const { readUsage } = require('../claude/usage.js');
const { OK_AFTER_MS, LIMIT_NAME } = require('../lib/limits.js');
const { fmtStamp } = require('../lib/schedule.js');

// [칸, 화면 이름(lib/limits.js LIMIT_NAME), 알릴 사용률]
const LIMITS = [
  ['fiveHour', LIMIT_NAME.fiveHour, 90],
  ['sevenDay', LIMIT_NAME.sevenDay, 80],
];

const SAME_MS = 60_000; // 초기화 시각이 이 안에서 같으면 같은 주기

/** 한 칸: 믿던 값(a) · 새로 온 값(b) → [믿을 값, b 를 받아들였나]
 *  같은 주기면 큰 쪽 (낮은 값 = 쉬던 세션의 옛 값) · 초기화 시각이 더 뒤면 새 주기 · 더 앞이면 지난 주기
 *  믿던 값의 주기가 끝났거나 견줄 초기화 시각이 없으면 온 값 그대로 · 온 값에 그 칸이 없으면 믿던 값을 주기가 끝날 때까지 */
function pickLimit(a, b, t) {
  const live = !!a && !!a.resetsAt && a.resetsAt > t;
  if (!b) return [live ? a : null, false];
  if (!live || !b.resetsAt) return [b, true];
  if (b.resetsAt > a.resetsAt + SAME_MS) return [b, true];
  if (b.resetsAt < a.resetsAt - SAME_MS) return [a, false];
  return b.pct >= a.pct ? [b, true] : [a, false];
}

/** 믿던 값(prev) + 파일에서 새로 읽은 값(next) → 믿을 값 · at = 마지막으로 받아들인 값이 써진 때 (옛 값만 오면 그대로 — 화면이 「값 N 전」으로 흐리게)
 *  src = 그 값을 가진 세션의 기록이 마지막으로 바뀐 때: 있으면 더 늦은 쪽을 믿는다 — 같은 주기 안에서 내려가도 (초기화권) · 온 값에 없는 칸은 믿던 값을 주기가 끝날 때까지 */
function mergeUsage(prev, next, t) {
  if (!prev) return next;
  if (next.src) {
    if (prev.src && next.src < prev.src) return prev; // 쉬던 세션의 옛 값
    const keep = (a, b) => b || (a && a.resetsAt && a.resetsAt > t ? a : null);
    return { fiveHour: keep(prev.fiveHour, next.fiveHour), sevenDay: keep(prev.sevenDay, next.sevenDay), at: next.at, src: next.src, keys: next.keys };
  }
  const [fiveHour, a] = pickLimit(prev.fiveHour, next.fiveHour, t);
  const [sevenDay, b] = pickLimit(prev.sevenDay, next.sevenDay, t);
  return { fiveHour, sevenDay, at: a || b ? next.at : prev.at, keys: next.keys };
}

class UsageWatch {
  /** m: 감시(monitor) — cfg · state · events · records(그 세션의 마지막 응답 시각) · save · warnOnce
   *  read: 시험이 바꿔 끼운다 (claude/usage.js readUsage) */
  constructor(m, read = readUsage) {
    this.m = m;
    this.read = read;
    this.mtime = null;
    this.cur = null; // { fiveHour, sevenDay, at, src, keys }
  }

  file() {
    return this.m.cfg.usageFile || path.join(this.m.cfg.claudeHome, 'csm-rate-limits.json');
  }

  /** 점검마다 */
  tick(t) {
    this.outrun();
    const r = this.read(this.file(), this.mtime);
    if (r) {
      this.mtime = r.mtime;
      if (r.mtime === null) this.cur = null;
      else if (r.usage) this.cur = mergeUsage(this.cur, this.dated(r.usage), t);
      else this.m.warnOnce('usage-format', { kind: 'system', action: '사용량 파일 형식', text: path.basename(this.file()) });
    }
    this.judge(t);
  }

  /** 값을 받은 때 = 그 세션이 마지막으로 응답을 받은 때 (사용률은 응답에 붙어 온다)
   *  기록 파일이 바뀐 때(transcript_at)로 보면 데몬이 쉬던 세션에 /model 을 넣기만 해도 옛 값이 「새 값」이 됐다 (초기화권 뒤에 옛 100% 가 되살아남 · 2026-12-22 리뷰)
   *  화면의 「값 N 전」도 이 시각으로 · 모르는 세션(관리하지 않는 폴더)은 기록 파일이 바뀐 때 그대로 */
  dated(u) {
    const tr = u.sid && this.m.records && this.m.records.trackers.get(u.sid);
    const a = tr && tr.summary.lastAssistant;
    const src = a ? a.t : u.src;
    return { ...u, src, at: src ? Math.min(u.at, src) : u.at };
  }

  /** 100% 인 값을 받은 뒤로 어느 세션이든 응답을 받았다 = 그 값은 이제 아니다 (초기화권) → 그 칸은 파일의 값부터 다시
   *  기록 시각(src)이 없는 값만 — 옛 statusline 스크립트는 같은 주기의 낮은 값을 옛 값과 가를 수 없어 큰 값만 믿는다 (mergeUsage) */
  outrun() {
    const u = this.cur;
    const ok = this.m.state.lastOkAt;
    if (!u || u.src || !ok || ok <= u.at + OK_AFTER_MS) return;
    const full = LIMITS.map(([k]) => k).filter((k) => u[k] && u[k].pct >= 100);
    if (!full.length) return;
    this.cur = { ...u };
    for (const k of full) this.cur[k] = null;
    this.mtime = null;
  }

  /** 믿던 값을 버린다 — 다음 점검에 파일의 값을 그대로 받는다
   *  사용자가 Fable 복귀를 지시했을 때 (초기화권을 쓰면 같은 주기 안에서 사용률이 내려간다 — 그 뒤에 손으로 복귀한다 · CLAUDE.md) */
  forget() {
    this.cur = null;
    this.mtime = null;
  }

  /** 넘은 한도 → 로그 한 번 (그 주기 · 그 한도) */
  judge(t) {
    const u = this.cur;
    if (!u) return;
    const st = this.m.state;
    const warned = st.usageWarned && typeof st.usageWarned === 'object' ? st.usageWarned : (st.usageWarned = {});
    for (const [k, label, at] of LIMITS) {
      const x = u[k];
      if (!x || x.pct < at || (x.resetsAt && x.resetsAt <= t)) continue;
      const key = String(x.resetsAt || 'none');
      if (warned[k] === key) continue;
      warned[k] = key;
      const when = x.resetsAt ? ` · 초기화 ${fmtStamp(x.resetsAt, this.m.cfg.fableReset.tz)}` : '';
      this.m.events.append({ kind: 'system', level: 'warn', action: `사용량 · ${label}`, text: `${Math.round(x.pct)}%${when}` });
      this.m.save();
    }
  }

  /** 화면용 — 파일을 본 적이 없으면 null · 초기화 시각이 지난 값은 그 주기가 끝난 것 (reset) */
  view(t) {
    const u = this.cur;
    if (!u) return null;
    const one = (x) => (!x ? null : x.resetsAt && x.resetsAt <= t ? { pct: null, resetsAt: null, reset: true } : { pct: x.pct, resetsAt: x.resetsAt });
    return { fiveHour: one(u.fiveHour), sevenDay: one(u.sevenDay), at: u.at };
  }
}

module.exports = { UsageWatch, mergeUsage };
