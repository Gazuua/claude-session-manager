'use strict';
/* 탭 다시 만들기 (SPEC 11.1 · 사용자 요청 2026-11-14): 예약 → 모두 쉴 때 → 대상 확인 → 탭을 닫고 → 슬롯 순서대로 새로 띄움 → 같은 대화로 떴는지 확인
 * 왜: 탭의 래퍼는 뜰 때 받은 환경 변수와 그때의 래퍼 코드를 계속 쥐고 있다 — 그 뒤에 설치한 것(PowerShell 7 등)이나 고친 래퍼를 쓰려면 탭째 다시 떠야 한다
 * - 닫는 방법: 종료 의도를 남기고 claude 만 끈다 (대상 확인 뒤 · win/kill.js) → 래퍼가 의도를 받아 스스로 끝난다 → 탭이 닫힌다
 *   셸 탭 (SPEC 10): 래퍼가 끝나는 코드를 보고 셸이 끝난다 · 평소 프롬프트에 있던 탭은 키로 깨운다 (nudge.js)
 * - 다시 뜰 때 메시지는 보내지 않는다: 모두 쉬던 세션이라 끊긴 일이 없고, 보내면 문맥 전체를 바로 읽는다
 * - 하나라도 확인이 안 되면 하지 않고 예약을 푼다 · 기존 탭(래퍼 없이 뜬 탭)이 있으면 「기존 탭 교체」가 먼저다 */
const { readSessionFiles } = require('../claude/registry.js');
const { normDir } = require('../lib/paths.js');
const { pidExists } = require('../win/proc.js');
const { verifyTarget } = require('../win/kill.js');
const { slotPath } = require('../slots.js');
const { slotState } = require('./state.js');

const VERIFY_MS = 3 * 60_000; // 다시 띄운 뒤 모두 같은 대화로 떴는지 기다리는 시간
const WRAPPER_EXIT_MS = 30_000; // 탭의 첫 프로세스(래퍼 · 셸)가 종료 의도를 받고 끝나기를 기다리는 시간 (기다리던 래퍼 탭은 3초마다 묻는다 · 셸 탭은 3초마다 깨운다)
const STEP_MS = 500; // 그동안 살펴보는 간격
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Recreate {
  /** m: 감시(monitor) — cfg · slots · state · events · now · save · kick · snap · launch · procQuery · readSession · killFn · restarter(대기열이 비었나) · cutover · nudger · regErrors */
  constructor(m, { exists = pidExists, wait = sleep } = {}) {
    this.m = m;
    this.exists = exists; // 프로세스가 있는지 (시험은 가짜)
    this.wait = wait;
    this.check = null; // 다시 띄운 뒤 확인 { deadline, expect: Map(slot → sessionId) }
    this.running = false;
  }

  schedule() {
    const m = this.m;
    const snap = m.snap;
    if (!snap) return { ok: false, status: 409, error: 'no-tab' };
    if (snap.legacy && !m.state.cutoverPending) return { ok: false, status: 409, error: 'legacy' }; // 기존 탭 교체가 먼저 — 교체를 예약해 두었으면 받는다 (tick 이 교체가 끝나기를 기다린다)
    const n = snap.slots.filter((v) => v.tab).length;
    if (!n) return { ok: false, status: 409, error: 'no-tab' };
    if (m.state.recreatePending) return { ok: true, already: true };
    m.state.recreatePending = { requestedAt: m.now() };
    m.events.append({ kind: 'restart', action: '다시 만들기 예약', text: `탭 ${n}개` });
    m.save();
    m.kick();
    return { ok: true };
  }

  cancel() {
    const m = this.m;
    if (!m.state.recreatePending) return { ok: true, changed: false };
    m.state.recreatePending = null;
    m.events.append({ kind: 'restart', action: '다시 만들기 취소' });
    m.save();
    return { ok: true, changed: true };
  }

  /** 화면용 */
  view() {
    const p = this.m.state.recreatePending;
    return { pending: !!p, requestedAt: p ? p.requestedAt : null, running: this.running || !!this.check };
  }

  /** 점검마다 */
  async tick(snap, t) {
    this.verify(snap, t);
    const m = this.m;
    const st = m.state;
    if (!st.recreatePending || this.running) return;
    const cut = m.cutover.view();
    if (cut.pending || cut.running) return; // 기존 탭 교체가 끝난 뒤에
    const tabs = snap.slots.filter((v) => v.tab);
    // 백그라운드로 넘어간 대화(SPEC 10.5)가 있으면 하지 않는다 — 그 세션을 먼저 다시 띄워 탭으로 되돌린다 (탭만 닫으면 대화가 백그라운드에 남는다)
    if (!tabs.length || snap.slots.some((v) => v.legacy || v.bg)) {
      if (tabs.length) m.events.append({ kind: 'restart', level: 'warn', action: '다시 만들기 보류', text: snap.slots.some((v) => v.legacy) ? '기존 탭 있음' : '백그라운드 세션 있음' });
      st.recreatePending = null;
      m.save();
      return;
    }
    // 모두 쉴 때만: 떠 있는 슬롯이 모두 대기(또는 한도로 멈춤)로 idleDebounceSec 이상 · 적용 대기 · 재시작 · 압축 중인 것이 없음
    const quiet = snap.slots.every((v) => !v.running || v.stopped || (!v.busy && v.since && t - v.since >= m.cfg.idleDebounceSec * 1000));
    if (!quiet || snap.slots.some((v) => v.pending || v.queued || v.compacting) || m.restarter.inflight.size) return;
    // 못 읽은 세션 파일이 있으면 기다린다 (그 세션이 「안 떠 있음」으로 보여 같은 대화를 또 띄울 수 있다)
    if (m.regErrors) return;
    this.running = true;
    try {
      await this.run(snap, tabs);
    } finally {
      this.running = false;
    }
  }

  /** 다시 띄운 뒤: 기한 안에 모두 래퍼 탭 · 같은 sessionId 로 떴는지 */
  verify(snap, t) {
    const c = this.check;
    if (!c) return;
    const m = this.m;
    const pending = [...c.expect].filter(([id, sid]) => {
      const v = snap.slots.find((x) => x.id === id);
      return !(v && v.wrapper && (!sid || (m.state.slots[id] || {}).sessionId === sid));
    });
    if (!pending.length) {
      m.events.append({ kind: 'restart', action: '다시 만들기 끝', text: `세션 ${c.expect.size}개` });
      this.check = null;
    } else if (t > c.deadline) {
      m.events.append({ kind: 'restart', level: 'warn', action: '다시 만들기 확인 필요', text: pending.map(([id]) => m.slots.find((x) => x.id === id)?.title || id).join(' ') });
      this.check = null;
    }
  }

  async run(snap, tabs) {
    const m = this.m;
    const st = m.state;
    const hold = (slotId, why) => {
      m.events.append({ kind: 'restart', level: 'warn', action: '다시 만들기 보류', slot: slotId, text: why });
      st.recreatePending = null;
      m.save();
    };
    // 0. 대상 확인 — 떠 있는 claude 는 끄기 전 확인을 모두 통과해야 한다 (하나라도 아니면 아무것도 하지 않는다)
    //    한꺼번에 묻는다 — 세션마다 프로세스 조회라 하나씩 하면 그동안 점검이 오래 멈춘다 (코드 리뷰 2026-12-02)
    const checked = await Promise.all(
      tabs.map(async (v) => {
        const slot = m.slots.find((x) => x.id === v.id);
        const sst = slotState(st, v.id);
        const claude = v.running ? await verifyTarget({ cfg: m.cfg, slot, st: sst, query: m.procQuery, readSession: m.readSession }) : null;
        return { v, slot, sst, claude };
      }),
    );
    const targets = [];
    for (const { v, slot, sst, claude } of checked) {
      if (claude && !claude.ok) return hold(v.id, claude.why);
      // 탭의 첫 프로세스: 셸 탭이면 셸 · 래퍼 탭이면 래퍼 — 이것이 끝나야 탭이 닫힌 것이다
      const shell = Number.isInteger(sst.shellPid) && !!sst.shellStart;
      const tabPid = shell ? sst.shellPid : sst.wrapperPid;
      if (!Number.isInteger(tabPid)) return hold(v.id, '래퍼 없음');
      targets.push({ slot, claudePid: claude ? claude.pid : null, byHand: !!(claude && claude.byHand), sessionId: (claude && claude.sessionId) || sst.sessionId || null, tabPid, shell });
    }
    const names = targets.map((x) => x.slot.title).join(' ');
    if (m.cfg.dryRun) {
      m.events.append({ kind: 'restart', action: '다시 만들기 (dry-run)', text: names });
      st.recreatePending = null;
      m.save();
      return;
    }
    // 1. 종료 의도를 남긴다 (래퍼가 받아 스스로 끝난다) · 같은 대화로 잇게 sessionId 를 적어 둔다 · 다시 뜰 때 메시지는 없다
    const t = m.now();
    for (const x of targets) {
      const sst = st.slots[x.slot.id];
      if (x.sessionId) sst.sessionId = x.sessionId;
      sst.stopIntent = { requestedAt: t };
      sst.launchReason = 'recreate';
      delete sst.restartIntent;
      delete sst.preCompact;
    }
    st.recreatePending = null;
    m.save();
    m.events.append({ kind: 'restart', action: '다시 만들기 시작', text: names });
    // 2. claude 를 끈다 — 한꺼번에 (꺼져 있던 탭은 래퍼가 기다리며 묻다가 종료 의도를 받는다)
    await Promise.all(
      targets
        .filter((x) => x.claudePid)
        .map(async (x) => {
          try {
            await m.killFn(x.claudePid);
            x.killed = true;
            if (x.byHand && m.nudger) await m.nudger.tidy(x.slot, st.slots[x.slot.id]); // 손으로 띄운 claude: 깨우는 키가 먹게 (SPEC 10.3)
          } catch (e) {
            m.events.append({ kind: 'restart', level: 'warn', action: '다시 만들기 · 끄기 실패', slot: x.slot.id, text: e.code ? String(e.code) : '' });
          }
        }),
    );
    // 3. 탭의 첫 프로세스가 끝나기를 기다린다 (탭이 닫힌다) · 평소 프롬프트에 있는 셸 탭은 스스로 묻지 않으니 깨운다 (간격 · 횟수는 nudge.js 가 지킨다)
    //    기한은 시계로 잰다 — 깨우기(프로세스 조회)에 드는 시간까지 (전에는 바퀴마다 0.5초만 더해 1분 넘게 늘었다 · 코드 리뷰 2026-12-02) · 바퀴 수도 그만큼까지 (시험의 가짜 기다림은 시계를 밀지 않는다)
    const until = m.now() + WRAPPER_EXIT_MS;
    for (let i = 0; i < WRAPPER_EXIT_MS / STEP_MS && m.now() < until && targets.some((x) => this.exists(x.tabPid)); i++) {
      // 셸 탭들은 한 번에 (프로세스 확인 · 표 읽기를 탭마다 따로 하지 않는다 · nudge.js pokeAll)
      await m.nudger.pokeAll(targets.filter((x) => x.shell && this.exists(x.tabPid)).map((x) => x.slot.id)).catch(() => {});
      await this.wait(STEP_MS);
    }
    // 4. 탭이 닫힌 슬롯과 원래 탭이 없던 슬롯을 슬롯 순서대로 띄운다 (한 창 · 순서 = 탭 순서) · 닫힌 슬롯의 의도는 지운다 (새 래퍼가 받아 닫히지 않게)
    //    안 닫힌 탭은 띄우지 않는다 (탭이 둘이 된다) — 종료 의도도 거둔다: 남겨 두면 그 탭에서 하던 일이 끝나는 대로 닫히고 다시 띄우는 쪽이 없다 (코드 리뷰 2026-12-02)
    //    claude 를 끈 탭이면 그 탭에서 같은 대화로 다시 띄운다 (메시지 없이 · 다시 만들기 확인에 넣는다) · 꺼져 있던 탭은 그대로 둔다
    const closed = new Set();
    const inPlace = new Set();
    for (const x of targets) {
      const sst = st.slots[x.slot.id];
      if (this.exists(x.tabPid)) {
        delete sst.stopIntent;
        delete sst.launchReason;
        if (x.killed && !x.slot.parked) {
          sst.restartIntent = { reason: null, firstInput: null, sessionId: x.sessionId, requestedAt: m.now() };
          inPlace.add(x.slot.id);
        }
        m.events.append({ kind: 'restart', level: 'warn', action: '다시 만들기 · 탭 남음', slot: x.slot.id, text: `${x.shell ? '셸' : '래퍼'} ${x.tabPid}${inPlace.has(x.slot.id) ? ' · 그 탭에서 띄움' : ''}` });
        continue;
      }
      delete sst.stopIntent;
      Object.assign(sst, { wrapperPid: null, wrapperStart: null, shellPid: null, shellStart: null, claudePid: null });
      closed.add(x.slot.id);
    }
    m.save();
    const was = new Set(targets.map((x) => x.slot.id));
    const liveDirs = new Set(
      readSessionFiles(m.cfg.claudeHome)
        .entries.filter((e) => e.entrypoint === 'cli' && e.kind !== 'bg' && this.exists(e.pid))
        .map((e) => normDir(e.cwd)),
    );
    const toLaunch = m.slots.filter((s) => {
      if (was.has(s.id) ? !closed.has(s.id) : (snap.slots.find((v) => v.id === s.id) || {}).tab) return false;
      if (!liveDirs.has(normDir(slotPath(m.cfg, s)))) return true;
      m.events.append({ kind: 'restart', level: 'warn', action: '다시 만들기 · 띄우기 안 함', slot: s.id, text: '세션 떠 있음' });
      return false;
    });
    await m.launch(m.cfg, toLaunch);
    this.check = { deadline: m.now() + VERIFY_MS, expect: new Map(targets.filter((x) => (closed.has(x.slot.id) || inPlace.has(x.slot.id)) && !x.slot.parked).map((x) => [x.slot.id, x.sessionId])) };
  }
}

module.exports = { Recreate };
