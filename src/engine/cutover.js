'use strict';
/* 기존 탭 교체 (SPEC 11 · Phase 7): 예약 → 모두 쉴 때 → 대상 확인 → 끄기 → 래퍼 탭 창 → 같은 sessionId 로 떴는지 확인
 * 「기존 탭」 = 래퍼 없이 뜬 관리 폴더의 claude (데몬 전에 사람이 띄운 탭)
 * 하나라도 확인이 안 되면 교체하지 않고 예약을 푼다 — 사람이 보고 다시 예약 */
const { readSessionFiles } = require('../claude/registry.js');
const { normDir } = require('../lib/paths.js');
const { pidExists } = require('../win/proc.js');
const { verifyLegacyTarget } = require('../win/kill.js');
const { slotPath } = require('../slots.js');
const { slotState } = require('./state.js');

const CUTOVER_VERIFY_MS = 3 * 60_000; // 교체 뒤 모두 같은 sessionId 로 떴는지 기다리는 시간

/** 기존 탭 하나 끝내기 (SPEC 11 · 대상은 verifyLegacyTarget 이 확인한 것만) — kill · endZero = 감시가 받은 끄기 함수 (monitor.js killFn · endZeroFn · 기본값 없음)
 *  claude 와 그 하위는 taskkill /T /F · 「cmd /k claude」 탭이면 cmd 는 종료 코드 0 으로 (WT 가 탭을 닫는다)
 *  코드 0 으로 못 끝내면 cmd 도 taskkill (끝난 탭이 남는다) → { tabClosed: true | false | null(PowerShell 탭 · 탭은 사용자 것) } */
async function endLegacy(x, { kill, endZero }) {
  if (x.kind !== 'cmd') {
    await kill(x.claudePid);
    return { tabClosed: null };
  }
  await kill(x.claudePid).catch(() => {}); // 이미 꺼졌어도 cmd 는 끝낸다 · 남은 claude 는 탭이 닫힐 때 같이 꺼진다
  try {
    await endZero(x.killPid, x.killStart);
    return { tabClosed: true };
  } catch (e) {
    await kill(x.killPid);
    return { tabClosed: false, why: e.code ? String(e.code) : 'error' };
  }
}

class Cutover {
  /** m: 감시(monitor) — cfg · slots · state · events · now · save · kick · snap · launch · procQuery · readSession · killFn · endZeroFn · lastBySlot · regErrors */
  constructor(m) {
    this.m = m;
    this.check = null; // 교체 뒤 확인 { deadline, expect: Map(slot → sessionId) }
    this.running = false;
  }

  schedule() {
    const m = this.m;
    const snap = m.snap;
    if (!snap || !snap.legacy) return { ok: false, status: 409, error: 'no-legacy' };
    if (m.state.cutoverPending) return { ok: true, already: true };
    m.state.cutoverPending = { requestedAt: m.now() };
    m.events.append({ kind: 'restart', action: '교체 예약', text: `기존 탭 ${snap.legacy}개` });
    m.save();
    m.kick();
    return { ok: true };
  }

  cancel() {
    const m = this.m;
    if (!m.state.cutoverPending) return { ok: true, changed: false };
    m.state.cutoverPending = null;
    m.events.append({ kind: 'restart', action: '교체 취소' });
    m.save();
    return { ok: true, changed: true };
  }

  /** 화면용 */
  view() {
    const p = this.m.state.cutoverPending;
    return { pending: !!p, requestedAt: p ? p.requestedAt : null, running: this.running || !!this.check };
  }

  /** 점검마다 */
  async tick(snap, t) {
    this.verify(snap, t);
    const m = this.m;
    const st = m.state;
    if (!st.cutoverPending || this.running) return;
    const legacy = snap.slots.filter((v) => v.legacy);
    if (!legacy.length) {
      st.cutoverPending = null;
      m.save();
      return;
    }
    // 모두 쉴 때만: 떠 있는 관리 슬롯이 모두 대기(또는 한도로 멈춤)로 idleDebounceSec 이상
    const quiet = snap.slots.every((v) => !v.running || v.stopped || (!v.busy && v.since && t - v.since >= m.cfg.idleDebounceSec * 1000));
    if (!quiet) return;
    // 못 읽은 세션 파일이 있으면 기다린다 (그 파일의 세션이 「안 떠 있음」으로 보여 같은 대화를 또 띄울 수 있음)
    if (m.regErrors) return;
    this.running = true;
    try {
      await this.run(snap, legacy);
    } finally {
      this.running = false;
    }
  }

  /** 교체 뒤: 기한 안에 모두 래퍼 탭 · 같은 sessionId 로 떴는지 */
  verify(snap, t) {
    const c = this.check;
    if (!c) return;
    const m = this.m;
    const pending = [...c.expect].filter(([id, sid]) => {
      const v = snap.slots.find((x) => x.id === id);
      return !(v && v.wrapper && (m.state.slots[id] || {}).sessionId === sid);
    });
    if (!pending.length) {
      m.events.append({ kind: 'restart', action: '교체 끝', text: `세션 ${c.expect.size}개` });
      this.check = null;
    } else if (t > c.deadline) {
      m.events.append({ kind: 'restart', level: 'warn', action: '교체 확인 필요', text: pending.map(([id]) => m.slots.find((x) => x.id === id)?.title || id).join(' ') });
      this.check = null;
    }
  }

  async run(snap, legacy) {
    const m = this.m;
    const st = m.state;
    const targets = [];
    for (const v of legacy) {
      const slot = m.slots.find((x) => x.id === v.id);
      const r = await verifyLegacyTarget({ cfg: m.cfg, slot, entry: m.lastBySlot && m.lastBySlot.get(v.id), query: m.procQuery, readSession: m.readSession });
      if (!r.ok) {
        m.events.append({ kind: 'restart', level: 'warn', action: '교체 보류', slot: v.id, text: r.why });
        st.cutoverPending = null;
        m.save();
        return;
      }
      targets.push({ slot, ...r });
    }
    const plan = targets.map((x) => `${x.slot.title} ${x.kind === 'cmd' ? 'cmd' : 'claude'} ${x.killPid}`).join(' · ');
    if (m.cfg.dryRun) {
      m.events.append({ kind: 'restart', action: '교체 (dry-run)', text: plan });
      st.cutoverPending = null;
      m.save();
      return;
    }
    // 1. 슬롯마다 sessionId 를 적어 둔다 → 래퍼가 --resume 으로 같은 대화를 잇는다
    for (const x of targets) {
      const s2 = slotState(st, x.slot.id);
      Object.assign(s2, { sessionId: x.sessionId, launchReason: 'cutover', wrapperPid: null, wrapperStart: null, claudePid: null });
    }
    st.cutoverPending = null;
    m.save();
    m.events.append({ kind: 'restart', action: '교체 시작', text: plan });
    // 2. 기존 탭의 프로세스만 끈다 (cmd /k claude 면 claude 뒤에 cmd 를 종료 코드 0 으로 → 탭이 닫힘 · PowerShell 이면 claude 만)
    for (const x of targets) {
      try {
        const r = await endLegacy(x, { kill: m.killFn, endZero: m.endZeroFn });
        if (r.tabClosed === false) m.events.append({ kind: 'restart', level: 'warn', action: '교체 · 탭 남음', slot: x.slot.id, text: r.why });
      } catch (e) {
        m.events.append({ kind: 'restart', level: 'warn', action: '교체 · 끄기 실패', slot: x.slot.id, text: e.code ? String(e.code) : '' });
      }
    }
    for (let i = 0; i < 20 && targets.some((x) => pidExists(x.claudePid)); i++) await new Promise((r) => setTimeout(r, 500));
    for (const x of targets) if (pidExists(x.claudePid)) m.events.append({ kind: 'restart', level: 'warn', action: '교체 · 안 꺼짐', slot: x.slot.id, text: `claude ${x.claudePid}` });
    // 3. 탭이 없는 슬롯을 슬롯 순서대로 래퍼 탭으로 띄운다 (한 창 · 순서 = 탭 순서)
    //    띄우기 직전에 세션 목록을 다시 읽어, 그 폴더에 아직 살아 있는 대화형 claude 가 있으면 그 슬롯은 띄우지 않는다
    const done = new Set(targets.map((x) => x.slot.id));
    const liveDirs = new Set(
      readSessionFiles(m.cfg.claudeHome)
        .entries.filter((e) => e.entrypoint === 'cli' && e.kind !== 'bg' && pidExists(e.pid))
        .map((e) => normDir(e.cwd)),
    );
    const toLaunch = m.slots.filter((x) => {
      if (!(done.has(x.id) || !(snap.slots.find((v) => v.id === x.id) || {}).tab)) return false; // 꺼 둔 세션도 탭 자리는 연다 (claude 는 안 뜬다 · SPEC 12.4)
      if (!liveDirs.has(normDir(slotPath(m.cfg, x)))) return true;
      m.events.append({ kind: 'restart', level: 'warn', action: '교체 · 띄우기 안 함', slot: x.id, text: '세션 떠 있음' });
      return false;
    });
    await m.launch(m.cfg, toLaunch);
    this.check = { deadline: m.now() + CUTOVER_VERIFY_MS, expect: new Map(targets.map((x) => [x.slot.id, x.sessionId])) };
  }
}

module.exports = { Cutover, endLegacy };
