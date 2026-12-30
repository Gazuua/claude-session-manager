'use strict';
/* 탭에서 claude 를 띄우는 프로그램(bin/tab.js)과 주고받기 (SPEC 10 · 내부 API)
 * - 래퍼 탭: bin/tab.js 가 탭의 첫 프로세스 (래퍼) — claude 가 꺼져 있는 동안에도 살아서 3초마다 묻는다
 * - 셸 탭:   탭의 첫 프로세스는 보통 PowerShell — bin/tab.js 는 그 안에서 claude 가 도는 동안만 산다
 *            claude 가 끝나고 의도가 없으면 스스로 끝난다 (평소 프롬프트) → 그 뒤의 의도는 데몬이 키로 전한다 (nudge.js)
 *            2026-12-30 부터 새로 연 셸 탭은 claude 를 셸이 바로 띄운다 (bin/tab.js --step 은 직전 · 직후에만 돈다) → 그 셸을 래퍼로 적는다 (wrapperPid = shellPid)
 *            뜬 claude 의 pid 는 알려 줄 프로그램이 없어 데몬이 그 셸의 자식에서 찾는다 (watchStart) · 끝났다는 알림이 안 오면 스스로 거둔다 (heal)
 * - plan:   무엇을 실행할까 (기동 · claude 끝남 · 「세션 종료됨」에서 기다리는 동안) → claude/launchplan.js
 * - report: claude 뜸 · claude 끝남 · 래퍼 끝남
 * - 등록: 래퍼 pid · 셸 pid 와 실제 시작 시각 — 나중에 탭이 살아 있는지 · claude 의 부모인지 이것으로 알아본다
 * - 셸 탭에서 손으로 띄운 claude (부모 = 그 탭의 셸)는 그 슬롯의 세션으로 받아들인다 — 데몬이 다시 띄울 수 있다 */
const path = require('node:path');
const { pidExists, SHELL_NAME_RE } = require('../win/proc.js');
const { isSlotShell } = require('../win/console-input.js');
const { planFor } = require('../claude/launchplan.js');
const { launchText, computeSpec } = require('../claude/launchspec.js');
const { liveKey } = require('../claude/registry.js');
const { saveSlots, withParked } = require('../slots.js');
const { slotState } = require('./state.js');

const COMPACT_WATCH_MS = 5 * 60_000; // 압축은 실제 세션에서 80 ~ 170초 걸렸다 (FINDINGS 10.9) → 5분 안에 흔적이 없으면 경고 (records.js)
const NAME_SETTLE_MS = 30_000; // 세션 이름을 누가 붙였는지는 뜬 지 이만큼 지난 뒤의 값만 적는다
// 탭의 물음에 답하기 전에 프로세스 확인(PowerShell)을 기다리는 한도 — 묻는 쪽(bin/tab.js)은 5 ~ 8초에 포기하고 혼자 정한다
//   전에는 끝까지 기다렸다: 바쁜 PC 에서 8초를 넘으면 의도만 써 버리고 답은 아무도 못 받아 탭이 닫히지 않았다 (FINDINGS 10.80)
const ADOPT_WAIT_MS = 3000;
const QUICK_EXIT_MS = 10_000; // 이보다 빨리 오류로 끝나면 「바로 끝남」 (지원하지 않는 옵션 조합 등 · SPEC 18)
const START_LOOK_MS = 200; // 셸이 띄운 claude 를 찾는 간격 · 이만큼까지 찾는다 (그 뒤에는 세션 목록에서 — observe)
const START_WAIT_MS = 20_000;
const HEAL_MS = 10_000; // 셸이 띄운 claude 가 없어졌는데 끝났다는 알림이 이만큼 안 오면 거둔다 (알리기 전에 Ctrl+C · 데몬이 꺼져 있던 사이에 끝남)
const isPid = (v) => Number.isInteger(v) && v > 0;
/** 셸이 claude 를 바로 띄운 탭인가 (래퍼 = 그 셸) */
const byShell = (st) => !!st && isPid(st.wrapperPid) && st.wrapperPid === st.shellPid;
/** 닿은 탭에서 뜨는 중인 claude 의 때 (떠 있지 않은 슬롯에 묻는다): 띄우라고 답함 (pendingLaunch) → 떴지만 세션 목록에 아직 없음 (claudePid) · 아니면 null
 *  안 보면 그 사이의 켜기가 탭을 하나 더 열거나, 뜨는 탭에 의도를 남긴다 (FINDINGS 10.87) */
const comingAt = (st) => (!st || !st.wrapperPid ? null : st.pendingLaunch ? st.pendingLaunch.at : st.claudePid ? st.claudeStartedAt : null);

class Wrappers {
  /** m: 감시(monitor) — cfg · slots · state · events · now · save · kick · procQuery · procTable · launchedAt */
  constructor(m, { exists = pidExists } = {}) {
    this.m = m;
    this.exists = exists; // 프로세스가 있는지 (시험은 가짜)
    this.goneAt = new Map(); // 슬롯 → 셸이 띄운 claude 가 없어진 것을 처음 본 때 (heal)
    this.shellAsked = new Map(); // 슬롯 → 셸을 다시 찾아 본 래퍼 pid (retryAdopt)
    this.lastAsk = new Map(); // 슬롯 → 마지막으로 물은 탭 { wrapperPid, shellPid } (늦게 온 확인이 그 탭의 것인지)
    this.adoptWaitMs = ADOPT_WAIT_MS;
  }

  /** gone(): 묻는 쪽이 그새 끊었나 (server/api.js) — 그러면 의도를 쓰지 않고 둔다 (다음에 묻는 탭이 받는다) */
  async plan({ slot: slotId, phase, wrapperPid, shellPid, step = false, gone = null }) {
    const m = this.m;
    if (!['start', 'exit', 'manual', 'poll'].includes(phase)) return { action: 'prompt' };
    const slot = m.slots.find((s) => s.id === slotId);
    if (slot) await this.adoptTab(slot.id, isPid(wrapperPid) ? wrapperPid : null, isPid(shellPid) ? shellPid : null);
    m.launchedAt.delete(slotId); // 띄운 탭이 닿았다 — 더는 「오는 중」이 아니다 (켜기가 이 탭을 깨워 쓴다 · monitor.js) · 띄우라고 답했으면 아래의 pendingLaunch 가 잇는다 (restarter.js launchingOf · 사이에 기다림을 두지 않는다)
    if (gone && gone()) return { action: 'prompt' };
    const p = planFor({ cfg: m.cfg, slots: m.slots, state: m.state, slotId, phase, consume: true });
    if (p.action === 'run' && slot && slot.parked) {
      // 꺼 둔 세션을 그 탭에서 띄웠다 (사람이 claude 를 침) → 켠 것으로 본다 (SPEC 12.4)
      m.slots = saveSlots(m.cfg, m.slots.map((s) => (s.id === slotId ? withParked(s, false) : s)));
      m.events.append({ kind: 'restart', action: '켜기', slot: slotId, text: '탭에서' });
    }
    if (p.action === 'run') {
      const st = m.state.slots[slotId];
      st.pendingLaunch = { launchId: p.launchId, spec: p.spec, sessionId: p.sessionId, firstInput: p.firstInput, reason: p.reason, at: m.now() };
      st.forceRelaunch = false;
      st.pendingReason = null;
      delete st.pendingResume;
      delete st.applyBy;
      if (p.firstInput === 'compact') st.compactWatch = { since: m.now(), deadline: m.now() + COMPACT_WATCH_MS };
    }
    if (phase !== 'poll' || p.action !== 'prompt') m.save();
    if (step && p.action === 'run' && isPid(shellPid)) this.watchStart(slotId, shellPid, p).catch(() => {}); // 기다리지 않는다
    return p;
  }

  /** 셸이 바로 띄운 claude 찾기: 그 셸의 자식 가운데 · 계획을 준 뒤에 뜬 · 그 프로그램 → 떴다고 적는다 (claude-start)
   *  못 찾으면 세션 목록에 나타날 때 적는다 (observe) — 그새 다른 계획을 줬거나 끝났으면 그만둔다 */
  async watchStart(slotId, shellPid, p, { every = START_LOOK_MS, waitMs = START_WAIT_MS } = {}) {
    const m = this.m;
    const from = Date.now() - 50;
    const exe = path.basename(p.claudePath).replace(/\.exe$/i, '').toLowerCase();
    for (const end = Date.now() + waitMs; Date.now() < end; ) {
      await new Promise((r) => setTimeout(r, every).unref());
      const st = m.state.slots[slotId];
      if (!st || !st.pendingLaunch || st.pendingLaunch.launchId !== p.launchId || st.wrapperPid !== shellPid) return;
      const table = await m.procTable().catch(() => null);
      let hit = null;
      for (const [pid, r] of table || []) if (r.ppid === shellPid && r.startMs >= from && r.name.replace(/\.exe$/i, '').toLowerCase() === exe && (!hit || r.startMs > hit.startMs)) hit = { pid, startMs: r.startMs };
      if (hit) return void this.report({ slot: slotId, event: 'claude-start', wrapperPid: shellPid, claudePid: hit.pid, launchId: p.launchId });
    }
  }

  /** 셸이 띄운 claude 가 없어졌는데 알림이 안 온 탭: 잠시 뒤 거둔다 → 아직 「띄우는 중 · 도는 중」인가
   *  거두지 않으면 평소 프롬프트에 있는 탭이 도는 것으로 남아 깨우는 키가 안 간다 (nudge.js due) */
  heal(slot, st, ent) {
    const m = this.m;
    const t = m.now();
    const busy = ent && ent.pid === st.claudePid ? true : isPid(st.claudePid) ? this.exists(st.claudePid) : !!st.pendingLaunch && t - st.pendingLaunch.at < START_WAIT_MS + HEAL_MS;
    if (busy) {
      this.goneAt.delete(slot.id);
      return true;
    }
    if (!this.goneAt.has(slot.id)) this.goneAt.set(slot.id, t);
    if (t - this.goneAt.get(slot.id) < HEAL_MS) return true;
    this.goneAt.delete(slot.id);
    st.wrapperPid = null;
    st.wrapperStart = null;
    st.claudePid = null;
    st.compactWatch = null;
    delete st.pendingLaunch;
    delete st.liveApply;
    return false;
  }

  /** 물어 온 탭의 래퍼 · 셸을 받아 둔다 — 둘을 한 번에 묻는다 (PowerShell 한 번)
   *  adoptWaitMs 안에 답이 없으면 래퍼 pid 만 적어 두고(시작 시각 없이) 돌아간다 · 답이 오면 그때 채운다 (그새 다른 탭이 물었으면 버린다) */
  async adoptTab(slotId, wrapperPid, shellPid) {
    const m = this.m;
    const st = slotState(m.state, slotId);
    const needW = wrapperPid && !(st.wrapperPid === wrapperPid && st.wrapperStart);
    const needS = shellPid && !(st.shellPid === shellPid && st.shellStart);
    if (!needW && !needS) return;
    const mine = { wrapperPid, shellPid };
    this.lastAsk.set(slotId, mine);
    let late = false;
    const ask = m.procQuery([needW && wrapperPid, needS && shellPid].filter(Boolean)).catch(() => null);
    const job = ask.then((r) => {
      if (late && this.lastAsk.get(slotId) !== mine) return;
      if (needS) this.setShell(st, shellPid, r);
      if (needW && (!late || st.wrapperPid === wrapperPid)) this.setWrapper(st, wrapperPid, r || (wrapperPid === shellPid && st.shellPid === shellPid && st.shellStart ? new Map([[shellPid, { name: 'pwsh', start: st.shellStart }]]) : null));
      if (!late) return;
      m.save();
      if (m.kick) m.kick();
    });
    let timer;
    const waited = await Promise.race([job.then(() => true), new Promise((r) => (timer = setTimeout(r, this.adoptWaitMs, false)))]);
    clearTimeout(timer);
    if (waited) return;
    late = true;
    if (needW) this.setWrapper(st, wrapperPid, null);
  }

  /** r = 프로세스 조회의 답 · null = 못 물음 → 시작 시각 없이 (점검마다 다시 묻는다 · retryAdopt) */
  setWrapper(st, pid, r) {
    const p = r && r.get(pid);
    st.wrapperPid = pid;
    st.wrapperStart = p && (/^node/i.test(p.name) || (pid === st.shellPid && SHELL_NAME_RE.test(p.name))) ? p.start : null; // 셸이 바로 띄우는 탭은 셸
  }

  setShell(st, pid, r) {
    const p = r && r.get(pid);
    if (r && (!p || !SHELL_NAME_RE.test(p.name))) return; // 셸이 아님 (시험 · 다른 곳에서 띄움) → 셸 탭으로 보지 않는다
    st.shellPid = pid;
    st.shellStart = p ? p.start : null;
  }

  /** 래퍼 pid 를 받아 두고 실제 시작 시각을 묻는다 */
  async adopt(slotId, pid) {
    const m = this.m;
    const st = slotState(m.state, slotId);
    if (st.wrapperPid === pid && st.wrapperStart) return;
    this.setWrapper(st, pid, await m.procQuery([pid]).catch(() => null));
  }

  /** 셸 탭: 그 탭의 셸(띄우는 프로그램의 부모) pid 를 받아 두고 실제 시작 시각을 묻는다 — PowerShell 이 아니면 받지 않는다 */
  async adoptShell(slotId, pid) {
    const m = this.m;
    const st = slotState(m.state, slotId);
    if (st.shellPid === pid && st.shellStart) return;
    this.setShell(st, pid, await m.procQuery([pid]).catch(() => null));
  }

  /** 점검마다: 등록 때 시작 시각을 못 읽었으면(PowerShell 이 그 순간 실패) 다시 읽는다 — 안 그러면 다음 재시작 때까지 래퍼 탭이 「기존 탭」으로 보인다 */
  async retryAdopt() {
    const m = this.m;
    for (const s of m.slots) {
      const st = m.state.slots[s.id];
      if (!st) continue;
      if (isPid(st.wrapperPid) && !st.wrapperStart && pidExists(st.wrapperPid)) await this.adopt(s.id, st.wrapperPid);
      if (isPid(st.shellPid) && !st.shellStart) {
        if (pidExists(st.shellPid)) await this.adoptShell(s.id, st.shellPid);
        else st.shellPid = null;
      }
      // 셸 탭인데 셸 pid 가 비었다 (전에 등록이 점검과 겹쳐 지워진 것 · FINDINGS 10.57) → 래퍼의 부모에서 다시 찾는다
      //   래퍼마다 한 번만 묻는다 (래퍼 탭은 셸이 없는 것이 맞다) · 못 물었으면 다음 점검에 다시
      if (isPid(st.wrapperPid) && st.wrapperStart && !isPid(st.shellPid) && this.shellAsked.get(s.id) !== st.wrapperPid) {
        this.shellAsked.set(s.id, st.wrapperPid);
        await this.findShell(s, st).catch(() => this.shellAsked.delete(s.id));
      }
    }
  }

  /** 래퍼의 부모가 그 슬롯 탭의 셸(PowerShell · bin\tab.ps1 -Slot <id>)이면 셸로 받아 둔다 — 아니면 그대로 둔다 */
  async findShell(slot, st) {
    const m = this.m;
    const wp = st.wrapperPid;
    const w = (await m.procQuery([wp])).get(wp);
    if (!w || w.start !== st.wrapperStart || !isPid(w.ppid)) return;
    const sh = (await m.procQuery([w.ppid], { cmdline: true })).get(w.ppid);
    if (!isSlotShell(sh, slot.id) || st.wrapperPid !== wp || isPid(st.shellPid)) return; // 묻는 사이에 바뀌었으면 그쪽이 맞다
    st.shellPid = w.ppid;
    st.shellStart = sh.start;
  }

  /** 점검마다 생존을 같이 확인할 래퍼 · 셸 (등록하면서 시작 시각을 받아 둔 것만) */
  liveTargets() {
    const m = this.m;
    const out = [];
    for (const s of m.slots) {
      const st = m.state.slots[s.id];
      if (!st) continue;
      if (st.wrapperPid && st.wrapperStart) out.push({ pid: st.wrapperPid, procStart: st.wrapperStart });
      if (st.shellPid && st.shellStart) out.push({ pid: st.shellPid, procStart: st.shellStart });
    }
    return out;
  }

  /** 점검마다 슬롯 하나: 래퍼 · 셸이 살아 있나 · 탭이 닫혔으면 지운다 · 띄운 claude 의 sessionId 를 배운다 · 손으로 띄운 claude 를 받아들인다
   *  @returns {{ wrapperAlive: boolean, shellAlive: boolean }} */
  observe(slot, ent, live) {
    const m = this.m;
    const st = m.state.slots[slot.id];
    // 생존 확인에 없는 것(pid + 시작 시각) = 이 점검이 도는 사이에 등록된 것 (등록하면서 방금 프로세스를 봤다) → 살아 있다
    //   없다고 「닫힘」으로 보면 방금 받은 래퍼 · 셸 pid 를 지운다 (여러 탭이 한꺼번에 뜰 때 · FINDINGS 10.57)
    const aliveOf = (pid, start) => {
      const l = live.get(liveKey({ pid, procStart: start }));
      return !!(st && pid && start && (!l || l.alive));
    };
    let wrapperAlive = aliveOf(st && st.wrapperPid, st && st.wrapperStart);
    if (st && st.wrapperPid && !wrapperAlive && st.wrapperStart) {
      st.wrapperPid = null; // 래퍼 탭이 닫혔다 · 셸 탭이면 띄우는 프로그램이 끝났다
      st.wrapperStart = null;
    }
    const shellAlive = aliveOf(st && st.shellPid, st && st.shellStart);
    if (st && st.shellPid && !shellAlive && st.shellStart) {
      st.shellPid = null; // 셸 탭이 닫혔다
      st.shellStart = null;
    }
    if (wrapperAlive && shellAlive && byShell(st)) {
      // 셸이 띄운 claude 가 세션 목록에 먼저 보였다 (아직 못 찾은 것 · watchStart) → 떴다고 적는다
      const l = ent && st.claudePid !== ent.pid && st.pendingLaunch ? live.get(liveKey(ent)) : null;
      if (l && l.alive && l.verified && l.ppid === st.shellPid) this.report({ slot: slot.id, event: 'claude-start', wrapperPid: st.wrapperPid, claudePid: ent.pid, launchId: st.pendingLaunch.launchId });
      wrapperAlive = this.heal(slot, st, ent);
    }
    if (st && st.byHand && (!ent || ent.pid !== st.claudePid)) {
      st.byHand = false; // 손으로 띄운 claude 가 끝났다 (알려 줄 래퍼가 없다)
      st.claudePid = null;
      if (!st.pendingLaunch) st.compactWatch = null; // 끝난 claude 에 시킨 압축은 기다리지 않는다
    }
    // 셸 탭에서 손으로 띄운 claude: 세션 목록의 그 폴더 세션 · 부모가 그 탭의 셸 → 이 슬롯의 세션으로 받아들인다
    // 띄운 사양은 모른다 → 지금 목표와 같다고 본다 (바로 다시 띄우지 않는다 · 다음 전환 · 설정 변경 때 정한 대로 다시 띄운다)
    if (ent && shellAlive && st.claudePid !== ent.pid) {
      const l = live.get(liveKey(ent));
      if (l && l.alive && l.verified && l.ppid === st.shellPid) {
        st.claudePid = ent.pid;
        st.claudeStartedAt = ent.startedAt || m.now();
        st.byHand = true;
        st.needsCheck = false; // 떴다 — 「확인 필요」는 풀린 것 (claude-start 와 같다)
        st.launchedSpec = computeSpec(slot, m.state.mode, m.cfg);
        delete st.pendingLaunch;
        delete st.liveApply;
        delete st.liveTyped;
        m.events.append({ kind: 'restart', action: '손으로 띄움', slot: slot.id });
      }
    }
    // 뜨다가 묻는 창에서 멈췄던 claude 가 답을 받고 떴다 → 「확인 필요」를 푼다 (전에는 그 표시와 남은 의도가 그대로였다 · FINDINGS 10.78)
    if (ent && st && st.claudePid === ent.pid && st.needsCheck) {
      st.needsCheck = false;
      delete st.checkWhy;
      delete st.restartIntent; // 못 쓴 의도 — 남겨 두면 다음에 사용자가 끝낸 claude 를 또 띄운다
    }
    // --continue · 새 대화 뒤 → 다음부터 --resume
    if (ent && st && st.claudePid === ent.pid && st.sessionId !== ent.sessionId) st.sessionId = ent.sessionId;
    // 그 대화의 이름을 누가 붙였나 (다음에 띄울 때: 아무도 안 붙였으면 슬롯 이름으로 · launchplan.js)
    //   뜬 지 30초가 지난 뒤의 값만 믿는다 — 막 뜬 세션은 이름을 되찾기 전일 수 있다 (그때 본 「이름 없음」으로 사용자가 붙인 이름을 덮지 않게)
    if (ent && st && st.claudePid === ent.pid && typeof ent.nameSource === 'string' && st.nameSource !== ent.nameSource && m.now() - (ent.startedAt || 0) >= NAME_SETTLE_MS) st.nameSource = ent.nameSource.slice(0, 20);
    return { wrapperAlive, shellAlive };
  }

  /** 래퍼가 알린다: claude-start · claude-exit · wrapper-exit */
  report({ slot: slotId, event, wrapperPid, claudePid, launchId, code, ms }) {
    const m = this.m;
    const slot = m.slots.find((s) => s.id === slotId);
    if (!slot) return { ok: false };
    const st = slotState(m.state, slotId);
    if (Number.isInteger(wrapperPid) && st.wrapperPid && st.wrapperPid !== wrapperPid) return { ok: false }; // 다른 탭의 래퍼
    const t = m.now();
    if (event === 'claude-start' && Number.isInteger(claudePid)) {
      const p = st.pendingLaunch && st.pendingLaunch.launchId === launchId ? st.pendingLaunch : null;
      st.claudePid = claudePid;
      st.claudeStartedAt = t;
      st.byHand = false;
      st.needsCheck = false; // 그 탭에 claude 가 떴다 — 「확인 필요」(다시 뜨지 않음)는 풀린 것 (탭에서 손으로 되살린 것도 · 코드 리뷰 2026-12-02)
      delete st.offIntent;
      delete st.liveApply; // 새 claude 다 — 앞 claude 에 넣은 명령의 확인은 거둔다 (SPEC 8.3)
      delete st.liveTyped;
      if (p) {
        st.launchedSpec = p.spec;
        if (p.sessionId) st.sessionId = p.sessionId;
        st.lastLaunch = { at: t, reason: p.reason, firstInput: p.firstInput };
      }
      delete st.pendingLaunch;
      m.events.append({ kind: 'restart', action: p && p.reason ? '재시작' : '띄움', slot: slotId, text: p ? launchText(p.spec, p.firstInput) : '' });
    } else if (event === 'claude-exit') {
      // 데몬이 끈 것(재시작 · 종료 의도가 있음)은 「바로 끝남」이 아니다
      const quick = Number.isFinite(ms) && ms < QUICK_EXIT_MS && code !== 0 && !st.restartIntent && !st.stopIntent && !st.offIntent;
      st.claudePid = null;
      st.compactWatch = null; // 끝난 claude 에 시킨 압축은 기다리지 않는다 (다시 띄우며 첫 입력으로 넣는 /compact 는 이 뒤의 plan 이 적는다)
      delete st.liveApply; // 넣은 명령의 확인도
      st.lastExit = { at: t, code: Number.isInteger(code) ? code : null, ms: Number.isFinite(ms) ? ms : null };
      if (quick) m.events.append({ kind: 'restart', level: 'warn', action: '바로 끝남', slot: slotId, text: `코드 ${code}` });
    } else if (event === 'wrapper-exit') {
      // 래퍼 탭: 탭이 닫힌다 · 셸 탭: 띄우는 프로그램만 끝난다 (셸은 남는다 — 닫히면 생존 확인에서 지운다)
      st.wrapperPid = null;
      st.wrapperStart = null;
      st.claudePid = null;
    } else return { ok: false };
    m.save();
    if (m.kick) m.kick(); // 화면 · 재시작기가 다음 점검을 기다리지 않게 (claude 가 뜸 · 끝남)
    return { ok: true };
  }
}

module.exports = { comingAt, Wrappers };
