'use strict';
/* 셸 탭 깨우기 (SPEC 10): 셸 탭이 평소 프롬프트에 있을 때 데몬의 재시작 · 종료 의도를 전한다
 * 래퍼 탭은 「세션 종료됨」에서 3초마다 스스로 묻지만, 셸 탭은 보통 PowerShell 이라 묻는 것이 없다
 * → 그 탭 콘솔에 키 하나(F24 · 키보드에 없는 키)를 넣는다. 탭의 PowerShell 은 프롬프트가 비어 있을 때만 claude 를 실행하고 (bin/tab.ps1),
 *   그렇게 뜬 bin/tab.js 가 데몬에 물어 의도를 받는다 (다시 띄움 · 탭 닫기)
 * - 언제: 의도(재시작 · 종료)가 있고 · 그 탭의 셸이 살아 있고 · claude 를 띄우는 프로그램이 돌고 있지 않을 때
 *   (돌고 있으면 claude 가 끝날 때 스스로 묻는다)
 * - 넣기 전 확인: 그 탭의 셸 (pid · 시작 시각 · 이름 · 명령줄 · win/console-input.js) · 셸 아래에 도는 프로그램이 없음
 *   (있으면 사용자가 그 탭에서 다른 일을 하는 중 — 건드리지 않는다)
 * - 3초에 한 번 · 의도 하나에 10번까지 · 안 되면 경고 하나 */
const { pidExists } = require('../win/proc.js');
const { verifyShellTab } = require('../win/console-input.js');

const GAP_MS = 3000; // 한 번 보고(넣고) 다시 보기까지 — 프로세스 조회가 무겁다
const MAX_TRIES = 10; // 의도 하나에 넣는 횟수
const BUSY_WARN_MS = 30_000; // 그 탭에서 다른 프로그램이 이만큼 계속 돌면 한 번 알린다

class Nudger {
  /** m: 감시(monitor) — cfg · state · events · now · procQuery · procTable · sendInputFn */
  constructor(m, { exists = pidExists } = {}) {
    this.m = m;
    this.exists = exists; // 프로세스가 있는지 (시험은 가짜)
    this.seen = new Map(); // slot → { key(의도 시각), n(넣은 횟수), checked(마지막으로 본 때), busySince, warned }
  }

  /** 점검마다: 의도가 남아 있는 셸 탭을 깨운다 (목록에서 빠진 슬롯의 종료 의도도) */
  async tick(t = this.m.now()) {
    const slots = this.m.state.slots;
    for (const id of Object.keys(slots)) {
      const st = slots[id];
      if (st && (st.stopIntent || st.restartIntent) && Number.isInteger(st.shellPid) && st.shellStart) await this.poke(id, t);
      else this.seen.delete(id);
    }
  }

  /** 슬롯 하나를 한 번 깨운다 → 'sent' 또는 안 한 이유 */
  async poke(id, t = this.m.now()) {
    const m = this.m;
    const st = m.state.slots[id];
    const it = st && (st.stopIntent || st.restartIntent);
    if (!it || !Number.isInteger(st.shellPid) || !st.shellStart) return 'none';
    // claude 를 띄우는 프로그램이 돌고 있다 → claude 가 끝나면 스스로 묻는다
    if (Number.isInteger(st.wrapperPid) && this.exists(st.wrapperPid)) return 'launcher';
    const prev = this.seen.get(id);
    const rec = prev && prev.key === it.requestedAt ? prev : { key: it.requestedAt, n: 0, checked: null, busySince: null, warned: false };
    this.seen.set(id, rec);
    const warn = (text) => {
      if (rec.warned) return;
      rec.warned = true;
      m.events.append({ kind: 'restart', level: 'warn', action: '탭 깨우기 안 됨', slot: id, text });
    };
    if (rec.n >= MAX_TRIES) {
      warn('응답 없음');
      return 'gave-up';
    }
    if (rec.checked !== null && t - rec.checked < GAP_MS) return 'wait';
    rec.checked = t;
    const v = await verifyShellTab({ slot: { id }, st, query: m.procQuery });
    if (!v.ok) {
      warn(v.why);
      return v.why;
    }
    // 그 셸 아래에 도는 프로그램이 없어야 한다 (claude · 사용자가 띄운 다른 것)
    let table;
    try {
      table = await m.procTable();
    } catch {
      return '프로세스 확인 실패';
    }
    for (const p of table.values()) {
      if (p.ppid !== st.shellPid) continue;
      if (rec.busySince === null) rec.busySince = t;
      if (t - rec.busySince >= BUSY_WARN_MS) warn('탭 사용 중');
      return 'busy';
    }
    rec.busySince = null;
    if (m.cfg.dryRun) return 'dry-run';
    rec.n++;
    try {
      await m.sendInputFn(v.pid, { key: 'f24' });
    } catch (e) {
      warn(String(e.code || 'error').slice(0, 40));
      return 'input';
    }
    return 'sent';
  }
}

module.exports = { Nudger, GAP_MS, MAX_TRIES };
