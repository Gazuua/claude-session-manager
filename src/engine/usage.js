'use strict';
/* 사용량 (5시간 · 주간 한도 · 사용자 요청 2026-11-28 · SPEC 14.9)
 * statusline 이 남긴 rate_limits 파일을 점검마다 본다 (바뀌었을 때만 읽음 · claude/usage.js) → 화면은 모델 카드
 * 넘으면 로그 한 번 — 세션 한도(5시간) 90% · 주간 한도 80% — 한 주기(초기화 시각)에 한 번 · 데몬을 다시 띄워도 되풀이 안 함 (state.usageWarned)
 *   → 폰 알림 「사용량」 묶음 (engine/notify.js) */
const path = require('node:path');
const { readUsage } = require('../claude/usage.js');
const { fmtStamp } = require('../lib/schedule.js');

// [칸, 화면 이름, 알릴 사용률]
const LIMITS = [
  ['fiveHour', '세션 한도', 90],
  ['sevenDay', '주간 한도', 80],
];

class UsageWatch {
  /** read: 시험이 바꿔 끼운다 */
  constructor(m, read = readUsage) {
    this.m = m;
    this.read = read;
    this.mtime = null;
    this.cur = null; // { fiveHour, sevenDay, at, keys }
  }

  file() {
    return this.m.cfg.usageFile || path.join(this.m.cfg.claudeHome, 'csm-rate-limits.json');
  }

  /** 점검마다 */
  tick(t) {
    const r = this.read(this.file(), this.mtime);
    if (r) {
      this.mtime = r.mtime;
      if (r.mtime === null) this.cur = null;
      else if (r.usage) this.cur = r.usage;
      else this.m.warnOnce('usage-format', { kind: 'system', action: '사용량 파일 형식', text: path.basename(this.file()) });
    }
    this.judge(t);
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

module.exports = { UsageWatch, LIMITS };
