'use strict';
/* 셸 탭 깨우기 (SPEC 10): 셸 탭이 평소 프롬프트에 있을 때 데몬의 재시작 · 종료 의도를 전한다
 * 래퍼 탭은 「세션 종료됨」에서 3초마다 스스로 묻지만, 셸 탭은 보통 PowerShell 이라 묻는 것이 없다
 * → 그 탭 콘솔에 키 하나(F24 · 키보드에 없는 키)를 넣는다. 탭의 PowerShell 은 프롬프트가 비어 있을 때만 claude 를 실행하고 (bin/tab.ps1),
 *   그렇게 뜬 bin/tab.js 가 데몬에 물어 의도를 받는다 (다시 띄움 · 탭 닫기)
 * - 언제: 의도(재시작 · 종료)가 있고 · 그 탭의 셸이 살아 있고 · claude 를 띄우는 프로그램이 돌고 있지 않을 때
 *   (돌고 있으면 claude 가 끝날 때 스스로 묻는다)
 * - 넣기 전 확인: 그 탭의 셸 (pid · 시작 시각 · 이름 · 명령줄 · win/console-input.js) · 셸 아래에 도는 프로그램이 없음
 *   (있으면 사용자가 그 탭에서 다른 일을 하는 중 — 건드리지 않는다 · 셸보다 먼저 뜬 「자식」은 pid 가 겹친 고아라 빼고 본다)
 * - 3초에 한 번 · 의도 하나에 10번까지 · 안 되면 경고 하나
 * - 여러 탭은 한꺼번에 (2026-12-02 리뷰 · 「명령 뒤 5초 안에」): 셸 확인은 한 번에 묻고 · 프로세스 표는 한 번 읽어 나눠 쓰고 · 키는 함께 넣는다
 *   (차례로 하면 탭 하나에 PowerShell 셋 · 약 0.8초 — 전체 켜기 때 8번째 탭은 6초 넘게 기다렸다) */
const { pidExists, startedBefore } = require('../win/proc.js');
const { verifyShellTab } = require('../win/console-input.js');

const GAP_MS = 3000; // 한 번 보고(넣고) 다시 보기까지 — 프로세스 조회가 무겁다
const MAX_TRIES = 10; // 의도 하나에 넣는 횟수
const BUSY_WARN_MS = 30_000; // 그 탭에서 다른 프로그램이 이만큼 계속 돌면 한 번 알린다

/** 전할 의도 (재시작 · 종료) — 그 탭의 셸을 알 때만 */
const intentOf = (st) => (st && Number.isInteger(st.shellPid) && st.shellStart && (st.stopIntent || st.restartIntent)) || null;

class Nudger {
  /** m: 감시(monitor) — cfg · state · events · now · procQuery · procTable · sendInputFn · resetFn(끈 탭 정리 · tidy) */
  constructor(m, { exists = pidExists } = {}) {
    this.m = m;
    this.exists = exists; // 프로세스가 있는지 (시험은 가짜)
    this.seen = new Map(); // slot → { key(의도 시각), n(넣은 횟수), checked(마지막으로 본 때), busySince, warned }
  }

  /** 점검마다: 의도가 남아 있는 셸 탭을 깨운다 (목록에서 빠진 슬롯의 종료 의도도) */
  async tick(t = this.m.now()) {
    const slots = this.m.state.slots;
    const ids = [];
    for (const id of Object.keys(slots)) {
      if (intentOf(slots[id])) ids.push(id);
      else this.seen.delete(id);
    }
    if (ids.length) await this.pokeAll(ids, t);
  }

  /** 슬롯 하나를 한 번 깨운다 → 'sent' 또는 안 한 이유 */
  async poke(id, t = this.m.now()) {
    return (await this.pokeAll([id], t)).get(id);
  }

  /** 여러 슬롯을 한 번씩 깨운다 → Map(slot → 'sent' 또는 안 한 이유) · 간격 · 횟수 · 바쁜 탭은 슬롯마다 따로 센다 */
  async pokeAll(ids, t = this.m.now()) {
    const m = this.m;
    const out = new Map();
    // 1. 볼 차례인 탭 (프로세스를 묻지 않고 정한다)
    const due = [];
    for (const id of new Set(ids)) {
      const x = this.due(id, t);
      if (typeof x === 'string') out.set(id, x);
      else due.push(x);
    }
    if (!due.length) return out;
    // 2. 그 슬롯 탭의 셸인가 — 한 번에 묻는다 (못 물었으면 탭마다 「프로세스 확인 실패」)
    let procs = null;
    try {
      procs = await m.procQuery(due.map((x) => x.st.shellPid), { cmdline: true });
    } catch {
      procs = null;
    }
    const query = async () => {
      if (!procs) throw new Error('query');
      return procs;
    };
    const shells = [];
    for (const x of due) {
      const v = await verifyShellTab({ slot: { id: x.id }, st: x.st, query });
      if (v.ok) shells.push({ ...x, pid: v.pid });
      else out.set(x.id, this.warn(x, v.why));
    }
    if (!shells.length) return out;
    // 3. 그 셸 아래에 도는 프로그램이 없어야 한다 (claude · 사용자가 띄운 다른 것) — 표는 한 번
    let table = null;
    try {
      table = await m.procTable();
    } catch {
      table = null;
    }
    const send = [];
    for (const x of shells) {
      if (!table) {
        out.set(x.id, '프로세스 확인 실패');
        continue;
      }
      // 셸보다 먼저 뜬 것은 그 셸의 자식이 아니다 (부모가 끝난 고아 · 셸이 그 pid 를 다시 씀) — 시작 시각을 모르면 자식으로 본다
      const shell = { start: x.st.shellStart };
      if ([...table.values()].some((p) => p.ppid === x.st.shellPid && !startedBefore(p, shell))) {
        if (x.rec.busySince === null) x.rec.busySince = t;
        if (t - x.rec.busySince >= BUSY_WARN_MS) this.warn(x, '탭 사용 중');
        out.set(x.id, 'busy');
        continue;
      }
      x.rec.busySince = null;
      if (m.cfg.dryRun) out.set(x.id, 'dry-run');
      else send.push(x);
    }
    // 4. 키 넣기 — 함께
    await Promise.all(
      send.map(async (x) => {
        x.rec.n++;
        try {
          await m.sendInputFn(x.pid, { key: 'f24' });
          out.set(x.id, 'sent');
        } catch (e) {
          out.set(x.id, this.warn(x, String(e.code || 'error').slice(0, 40), 'input'));
        }
      }),
    );
    return out;
  }

  /** 손으로 띄운 claude 를 끈 뒤 그 탭의 터미널 모드를 되돌린다 (SPEC 10.3 · FINDINGS 10.75) → 'ok' 또는 안 된 까닭
   *  래퍼가 띄운 claude 는 래퍼가 정리한다 (bin/tab.js resetTerminal) — 손으로 띄운 것은 정리해 줄 프로그램이 없어
   *  마우스 추적 · 포커스 알림이 켜진 채 남고 마우스를 움직일 때마다 프롬프트에 글이 쳐진다 → 깨우는 키(F24)가 「치는 중」으로 막힌다
   *  끄기는 이미 된 것이다 — 안 되면 경고 하나만 남긴다 (탭 확인 · 콘솔 붙기 실패의 오류 코드) */
  async tidy(slot, st) {
    const m = this.m;
    if (m.cfg.dryRun || typeof m.resetFn !== 'function') return 'off';
    let why;
    try {
      const v = await verifyShellTab({ slot, st, query: m.procQuery });
      if (v.ok) {
        await m.resetFn(v.pid);
        return 'ok';
      }
      why = v.why;
    } catch (e) {
      why = String(e.code || 'error').slice(0, 40);
    }
    m.events.append({ kind: 'restart', level: 'warn', action: '탭 정리 안 됨', slot: slot.id, text: why });
    return why;
  }

  /** 그 슬롯을 지금 볼 차례인가 → { id, st, rec } 또는 안 볼 이유 */
  due(id, t) {
    const st = this.m.state.slots[id];
    const it = intentOf(st);
    if (!it) return 'none';
    // claude 를 띄우는 프로그램이 돌고 있다 → claude 가 끝나면 스스로 묻는다
    if (Number.isInteger(st.wrapperPid) && this.exists(st.wrapperPid)) return 'launcher';
    const prev = this.seen.get(id);
    const rec = prev && prev.key === it.requestedAt ? prev : { key: it.requestedAt, n: 0, checked: null, busySince: null, warned: false };
    this.seen.set(id, rec);
    if (rec.n >= MAX_TRIES) return this.warn({ id, rec }, '응답 없음', 'gave-up');
    if (rec.checked !== null && t - rec.checked < GAP_MS) return 'wait';
    rec.checked = t;
    return { id, st, rec };
  }

  /** 안 된 까닭은 의도 하나에 한 번만 남긴다 → ret (주지 않으면 그 까닭) */
  warn({ id, rec }, text, ret = text) {
    if (!rec.warned) {
      rec.warned = true;
      this.m.events.append({ kind: 'restart', level: 'warn', action: '탭 깨우기 안 됨', slot: id, text });
    }
    return ret;
  }
}

module.exports = { Nudger, GAP_MS, MAX_TRIES };
