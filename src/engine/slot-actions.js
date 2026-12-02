'use strict';
/* 대시보드 슬롯 동작 (SPEC 6.5 · 8 · 11 · 12 · 14.2): 설정 · 재시작 (하나 · 전체) · 지금 압축 · 켜기 · 끄기 · 빼기 · 추가 · 빠진 세션 띄우기
 * API(server/api.js)가 값을 검사한 뒤 부른다 — 여기서도 한 번 더 본다 (폴더는 후보에서만 · id 는 서버가 만든다)
 * 폴더와 대화 기록은 어떤 경우에도 지우지 않는다 (SPEC 12)
 * 꺼 둠 (SPEC 12.4 · slots.json 의 parked): 대시보드에서 끈 세션 · 바로 띄우지 않고 넣은 폴더 — 켜기 전까지 스스로 띄우지 않는다 */
const path = require('node:path');
const { readSessionFiles } = require('../claude/registry.js');
const { normDir } = require('../lib/paths.js');
const { FAMILY_LABEL } = require('../claude/models.js');
const { pidExists } = require('../win/proc.js');
const { hasConversation } = require('../claude/projects.js');
const { newSessionId } = require('../claude/launchspec.js');
const { verifyTarget } = require('../win/kill.js');
const { saveSlots, validGroupName, addableDir, dirParts, normRel, newSlot, withParked, validFolderName, createFolder, MODEL_POLICIES, EFFORT_POLICIES, IDLE_COMPACT, normAc } = require('../slots.js');

/** 탭 이름 기본값: 폴더의 마지막 마디 · 이미 있으면 「위 마디-마지막 마디」 (여러 단계 폴더에서 같은 이름이 흔하다 · 예: app) */
function defaultTitle(dir, slots) {
  const parts = dir.split('/');
  const last = parts[parts.length - 1];
  const taken = (t) => slots.some((s) => s.title.toLowerCase() === t.toLowerCase());
  if (!taken(last) || parts.length < 2) return last;
  return `${parts[parts.length - 2]}-${last}`;
}

const CLOSE_WAIT_MS = 15_000; // 끄기 · 빼기 뒤 탭이 닫히기를 기다리는 시간 — 그동안의 켜기는 받지 않는다 (닫히는 탭과 새 탭이 엇갈리지 않게)
const POLICY_LABEL = { auto: '자동', ...FAMILY_LABEL };
const acText = (ac) => (ac.enabled ? `켜짐 · ${ac.window}` : '꺼짐');
const IDLE_TEXT = { on: '20만부터', '100k': '10만부터', off: '끔' }; // 쉴 때 압축 (SPEC 6.6)
const idleOf = (ac) => normAc(ac).idle;

class SlotActions {
  /** m: 감시(monitor) — cfg · slots(바꾸면 다시 넣는다) · state · events · now · save · kick · tick · snap · viewById · launch · procQuery · restarter */
  constructor(m) {
    this.m = m;
  }

  /** 슬롯 설정 (SPEC 6.5 · 14.2): 바꾸면 적용 대기 → 쉴 때(기본) 또는 지금 다시 띄운다 */
  updateSettings(id, { model, effort, autocompact, ultracode, apply = 'idle', log = true }) {
    const m = this.m;
    const i = m.slots.findIndex((s) => s.id === id);
    if (i < 0) return { ok: false, status: 404, error: 'slot' };
    const old = m.slots[i];
    // 쉴 때 압축을 안 보냈으면(PC 표의 고르기 칸 · 옛 화면) 그 세션의 것 그대로
    const next = { ...old, model: model ?? old.model, effort: effort ?? old.effort, autocompact: autocompact ? normAc({ ...autocompact, idle: autocompact.idle ?? idleOf(old.autocompact || {}) }) : old.autocompact, ultracode: ultracode ?? !!old.ultracode };
    const parts = [];
    if (next.model !== old.model) parts.push(`모델 ${POLICY_LABEL[next.model]}`);
    if (next.effort !== old.effort) parts.push(`effort ${next.effort === 'auto' ? '자동' : next.effort}`);
    if (acText(next.autocompact) !== acText(old.autocompact)) parts.push(`자동 압축 ${acText(next.autocompact)}`);
    if (idleOf(next.autocompact) !== idleOf(old.autocompact || {})) parts.push(`쉴 때 압축 ${IDLE_TEXT[idleOf(next.autocompact)]}`);
    if (next.ultracode !== !!old.ultracode) parts.push(`Ultracode ${next.ultracode ? '켬' : '끔'}`);
    if (!parts.length) return { ok: true, changed: false };
    const list = [...m.slots];
    list[i] = next;
    m.slots = saveSlots(m.cfg, list);
    const st = m.state.slots[id] || (m.state.slots[id] = {});
    st.pendingReason = `설정 변경(${parts.join(' · ')})`;
    delete st.pendingResume; // 앞서 모드 전환이 정해 둔 것(복귀 때는 보내지 않음)은 새 이유에 맞지 않는다 → 설정(이어서 진행)을 따른다 (SPEC 9)
    st.applyWhen = apply === 'now' ? 'now' : 'idle';
    st.applyBy = 'user'; // 사용자가 바꾼 것 — 재시작 횟수 제한에서 뺀다 (쉴 때 적용도 · restarter.js)
    m.restarter.cancel(id);
    if (log) m.events.append({ kind: 'settings', action: '설정', slot: id, text: `${parts.join(' · ')} · ${apply === 'now' ? '지금' : '쉴 때'}` });
    m.save();
    m.kick(); // 쉴 때 적용도 바로 본다 — 이미 충분히 쉰 세션은 다음 점검을 기다리지 않고 다시 뜬다
    return { ok: true, changed: true };
  }

  /** 전체 설정 (SPEC 6.5 · 14.4 · 2026-11-23 모델 · 11-26 effort · 자동 압축까지): 모든 슬롯을 한 번에 — 준 칸만 바꾸고 안 준 칸은 그대로
   *  적용은 슬롯 하나와 같다 (쉴 때 · 지금) · 문맥이 크면 먼저 압축 (8.2 · 재시작기) · 로그는 한 줄 */
  /** 묶음 하나(group) 또는 전체(없으면)의 슬롯 — 없는 묶음이면 null (SPEC 12.7) */
  scoped(group) {
    if (group === undefined || group === null) return this.m.slots;
    const list = this.m.slots.filter((s) => s.group === group);
    return list.length ? list : null;
  }

  /** idle = 쉴 때 압축만 바꿀 때 (자동 압축 켬 · 기준은 세션마다 그대로)
   *  모델 (SPEC 7.2 · 사용자 요청 2026-11-30): 모든 세션에 모델을 고르면 계기판의 모델 고르기와 같은 일이다 — 슬롯은 모두 「자동」으로 두고 모드를 그 모델로 바꾼다
   *  (세션마다 고정하면 계기판의 모델과 따로 놀고 · 고정 Fable 은 한도 때 자동 전환이 안 된다 · FINDINGS 10.35) · 묶음이 일부일 때만 세션마다 정한다
   *  Fable 로 갈 때는 계기판과 같이 먼저 확인한다 (probe) — 막혀 있으면 아무것도 바꾸지 않는다 (409 fable · 「그래도 복귀」는 계기판에서) */
  async updateAllSettings({ model, effort, autocompact, idle, ultracode, apply = 'idle', group } = {}) {
    const m = this.m;
    const pool = this.scoped(group);
    if (!pool) return { ok: false, status: 404, error: 'group' };
    if (model !== undefined && !MODEL_POLICIES.includes(model)) return { ok: false, status: 400, error: 'model' };
    if (effort !== undefined && !EFFORT_POLICIES.includes(effort)) return { ok: false, status: 400, error: 'effort' };
    if (autocompact !== undefined && !(autocompact && typeof autocompact.enabled === 'boolean' && m.cfg.autocompactWindows.includes(autocompact.window || 'auto'))) return { ok: false, status: 400, error: 'autocompact' };
    if (idle !== undefined && !IDLE_COMPACT.includes(idle)) return { ok: false, status: 400, error: 'idle' };
    if (ultracode !== undefined && typeof ultracode !== 'boolean') return { ok: false, status: 400, error: 'ultracode' };
    if (model === undefined && effort === undefined && autocompact === undefined && idle === undefined && ultracode === undefined) return { ok: false, status: 400, error: 'empty' };
    const toMode = model !== undefined && model !== 'auto' && pool.length === m.slots.length ? model : null;
    const switching = !!toMode && m.state.mode !== toMode;
    if (switching && toMode === 'fable') {
      const p = await m.mode.runProbe();
      if (p.result !== 'available') return { ok: false, status: 409, error: 'fable', probe: p.result };
    }
    if (toMode) model = 'auto';
    // 세션마다 바뀐 뒤의 자동 압축: 준 칸만 덮는다 (쉴 때 압축은 idle 또는 autocompact.idle · 안 주면 그 세션 것)
    const acFor = (s) => {
      const base = normAc(s.autocompact || {});
      if (autocompact) Object.assign(base, { enabled: autocompact.enabled, window: autocompact.window || 'auto' });
      const id2 = idle ?? (autocompact && autocompact.idle);
      if (id2) base.idle = id2;
      return base;
    };
    const touchAc = autocompact !== undefined || idle !== undefined;
    // 쉴 때 압축은 자동 압축이 켜진 세션만 견준다 — 꺼져 있으면 띄울 때 쓰지 않는다 (launchspec idleOf · 화면의 셈과 같다)
    const acDiffers = (s, a = acFor(s)) => acText(s.autocompact) !== acText(a) || (a.enabled && idleOf(s.autocompact || {}) !== a.idle);
    const differs = (s) => (model !== undefined && s.model !== model) || (effort !== undefined && s.effort !== effort) || (touchAc && acDiffers(s)) || (ultracode !== undefined && !!s.ultracode !== ultracode);
    const ids = pool.filter(differs).map((s) => s.id);
    for (const id of ids) {
      const s = pool.find((x) => x.id === id);
      this.updateSettings(id, { model, effort, autocompact: touchAc ? acFor(s) : undefined, ultracode, apply, log: false });
    }
    if (ids.length) {
      const ac = autocompact ? normAc(autocompact) : null;
      const idleNew = idle ?? (autocompact && autocompact.idle);
      const what = [model !== undefined && `모델 ${POLICY_LABEL[toMode || model]}`, effort !== undefined && `effort ${effort === 'auto' ? '자동' : effort}`, ac && `자동 압축 ${acText(ac)}`, idleNew && `쉴 때 압축 ${IDLE_TEXT[idleNew]}`, ultracode !== undefined && `Ultracode ${ultracode ? '켬' : '끔'}`].filter(Boolean).join(' · ');
      m.events.append({ kind: 'settings', action: `${group || '전체'} 설정`, text: `${what} · 세션 ${ids.length}개 · ${apply === 'now' ? '지금' : '쉴 때'}` });
      m.save();
    }
    // 모드는 슬롯을 「자동」으로 돌린 뒤에 바꾼다 — 따로 정해 둔 세션도 같은 전환으로 간다 (이유 · 이어서 진행 메시지가 다른 세션과 같다) · 사이에 점검이 끼지 않는다
    if (switching) await m.mode.manual(toMode, { force: true, when: apply });
    return { ok: true, changed: ids, ...(toMode ? { mode: m.state.mode } : {}) };
  }

  /** 예전 이름 (화면이 옛 판으로 남아 있을 때) — 모델만 · 쉴 때 */
  updateAllModels(model) {
    return this.updateAllSettings({ model });
  }

  /** 쉬는 줄 알고 연 확인 창에서 온 것 (idleSeen · 화면 actions.js idleRun · webcode#0): 한 번 더 점검해 그새 일을 시작했으면 하지 않는다
   *  → 409 busy (화면이 경고를 붙여 다시 묻는다) · 아니면 run() — 마지막 점검은 최대 tickSec 전이다 (commands.js 와 같다) */
  async ifStillIdle(id, run) {
    await this.m.tick();
    const v = this.m.viewById(id);
    if (v && v.busy) return { ok: false, status: 409, error: 'busy' };
    return run();
  }

  /** 재시작 · 지금 압축 (SPEC 8 · 8.1): 사용자가 누른 것 — 횟수 제한에서 뺀다 · idleSeen 이면 다시 보고 정한다 (Promise · ifStillIdle) */
  requestRestart(id, { now = false, compact = false, idleSeen = false } = {}) {
    if (idleSeen) return this.ifStillIdle(id, () => this.requestRestart(id, { now, compact }));
    const m = this.m;
    const v = m.viewById(id);
    if (!v) return { ok: false, status: 404, error: 'slot' };
    if (!v.tab || (v.running && !v.wrapper)) return { ok: false, status: 409, error: v.running ? 'legacy' : 'no-tab' };
    // 이어서 진행 메시지는 설정(이어서 진행 · SPEC 9)을 따른다 — 끄는 순간에 정한다 (restarter.js bySetting)
    // 압축: 모델이 바뀌기를 기다리는 세션이면 지금 모델로 (전환 전 압축으로 삼는다 · restarter.js compactJob) · 재시작은 바꾼 설정을 적용한다
    const job = m.restarter.enqueue({ slot: id, reason: compact ? '압축' : '수동 재시작', ...(compact ? m.restarter.compactJob(v) : { bySetting: true }), when: now ? 'now' : 'idle', user: true });
    m.kick();
    return { ok: true, queued: job.id, when: job.when };
  }

  /** 전체 재시작 (SPEC 8 · 14.4 · 사용자 요청 2026-11-30): 관리 탭으로 떠 있는 세션을 모두 다시 띄운다 — 세션 하나의 재시작과 같다 (사용자가 누른 것 · 이어서 진행은 설정대로)
   *  쉬는 세션은 바로 · 작업 중인 세션은 when 대로 (idle = 쉴 때 · now = 지금 끊고) · 꺼진 세션 · 기존 탭은 빼고 · 보호 슬롯도 한다 (끄는 것이 아니다) · 로그는 한 줄
   *  compact = 전체 압축 (SPEC 8.1 · 같은 날): 세션 하나의 「지금 압축」을 모두에 — 이미 압축 중인 세션 · 한도로 멈춘 세션(압축이 실패한다)은 뺀다 */
  async restartAll({ when = 'idle', group, compact = false } = {}) {
    const m = this.m;
    const pool = this.scoped(group);
    if (!pool) return { ok: false, status: 404, error: 'group' };
    await m.tick(); // 작업 중 · 쉼이 그새 바뀌었을 수 있다 (마지막 점검은 몇 초 전 것 · commands.js 와 같다)
    const targets = pool.filter((s) => {
      const v = m.viewById(s.id);
      return v && v.tab && v.running && v.wrapper && !(compact && (v.compacting || v.stopped));
    });
    if (!targets.length) return { ok: false, status: 409, error: 'none' };
    const waiting = targets.filter((s) => when !== 'now' && m.viewById(s.id).busy).map((s) => s.id);
    for (const s of targets) m.restarter.enqueue({ slot: s.id, reason: compact ? '압축' : '수동 재시작', ...(compact ? m.restarter.compactJob(m.viewById(s.id)) : { bySetting: true }), when: waiting.includes(s.id) ? 'idle' : 'now', user: true });
    m.events.append({ kind: 'restart', action: `${group || '전체'} ${compact ? '압축' : '재시작'}`, text: `${targets.map((s) => s.title).join(' ')}${waiting.length ? ` · 쉴 때 ${waiting.length}` : ''}` });
    m.kick();
    return { ok: true, queued: targets.map((s) => s.id), waiting };
  }

  /** 빼기 (SPEC 12.3): 목록에서만 · 세션도 종료(쉴 때만) */
  async remove(id, { stopSession = false } = {}) {
    const m = this.m;
    const slot = m.slots.find((s) => s.id === id);
    if (!slot) return { ok: false, status: 404, error: 'slot' };
    if (slot.protected) return { ok: false, status: 403, error: 'protected' };
    const v = m.viewById(id);
    if (stopSession && v && v.busy) return { ok: false, status: 409, error: 'busy' };
    const st = m.state.slots[id] || (m.state.slots[id] = {});
    let stopped = false;
    if (stopSession && v && v.tab) {
      if (v.running && !v.wrapper) return { ok: false, status: 409, error: 'legacy' };
      const r = await this.stopSession(slot, v, st, { kind: 'settings', failAction: '빼기 실패' });
      if (!r.ok) return r; // 못 껐으면 목록에서도 빼지 않는다
      stopped = r.stopped;
    }
    m.restarter.drop(id);
    // 셸 탭 (SPEC 10): 종료 의도를 전하려면 그 탭의 셸을 알아야 한다 → 의도와 함께 남긴다
    const shell = st.stopIntent && Number.isInteger(st.shellPid) && st.shellStart ? { shellPid: st.shellPid, shellStart: st.shellStart, wrapperPid: st.wrapperPid || null } : {};
    m.state.slots[id] = st.stopIntent ? { stopIntent: st.stopIntent, ...shell } : {};
    m.slots = saveSlots(m.cfg, m.slots.filter((s) => s.id !== id));
    m.events.append({ kind: 'settings', action: '빼기', slot: id, text: [stopSession ? '세션도 종료' : '목록에서만', m.cfg.dryRun && stopSession ? 'dry-run' : null].filter(Boolean).join(' · ') });
    m.save();
    if (stopped) await m.nudger.poke(id).catch(() => {}); // 평소 프롬프트에 있는 셸 탭이면 바로 전한다 (아니면 아무것도 안 한다)
    return { ok: true, stopped };
  }

  /** 세션 끄고 탭 닫기 (빼기 · 세션도 종료 / 끄기): 종료 의도를 남기고 그 claude 만 끈다 (대상 확인 뒤 · win/kill.js) → 래퍼가 의도를 받아 탭이 닫힌다
   *  claude 가 꺼져 있으면 기다리던 래퍼가 묻다가 받는다 · 평소 프롬프트의 셸 탭은 부른 쪽이 깨운다 (nudger.poke)
   *  dry-run · 탭이 없으면 아무것도 하지 않는다 · 못 껐으면 종료 의도도 거둔다 (남겨 두면 나중에 그 탭이 엉뚱하게 닫힌다)
   *  @returns {Promise<{ok: true, stopped: boolean} | {ok: false, status: number, error: string}>} */
  async stopSession(slot, v, st, { kind, failAction }) {
    const m = this.m;
    if (!v || !v.tab || m.cfg.dryRun) return { ok: true, stopped: false };
    st.stopIntent = { requestedAt: m.now() };
    if (v.running) {
      const target = await verifyTarget({ cfg: m.cfg, slot, st, query: m.procQuery, readSession: m.restarter.readSession });
      if (!target.ok) {
        delete st.stopIntent;
        return { ok: false, status: 409, error: target.why };
      }
      try {
        await m.restarter.kill(target.pid);
      } catch (e) {
        delete st.stopIntent;
        m.events.append({ kind, level: 'warn', action: failAction, slot: slot.id, text: String(e.code || 'error').slice(0, 40) });
        return { ok: false, status: 500, error: 'kill' };
      }
    }
    return { ok: true, stopped: true };
  }

  /** 끄기 (SPEC 12.4 · 2026-11-26 탭 순서): claude 만 끈다 · 탭은 그 자리에 평소 프롬프트로 남는다 (닫으면 다시 켤 때 창 맨 끝에 붙는다)
   *  목록에는 남는다 (꺼 둠) — 켜기 전까지 재부팅 · 배치 · 빠진 세션 띄우기로도 claude 는 뜨지 않는다 (탭 자리는 연다)
   *  작업 중이어도 끈다 (확인 창이 알린다 · 재시작과 같다) · 기존 탭은 끄지 않는다
   *  보호 슬롯도 하나씩은 끌 수 있다 (2026-11-25 — 보호는 「뺄 수 없다」뿐이다 · 켜기로 되돌린다) · 전체 끄기는 보호 슬롯을 뺀다 (offAll)
   *  idleSeen: 쉬는 줄 알고 연 확인 창 — 그새 일을 시작했으면 끄지 않는다 (409 busy · ifStillIdle) */
  async off(id, { log = true, idleSeen = false } = {}) {
    if (idleSeen) return this.ifStillIdle(id, () => this.off(id, { log }));
    const m = this.m;
    const slot = m.slots.find((s) => s.id === id);
    if (!slot) return { ok: false, status: 404, error: 'slot' };
    const v = m.viewById(id);
    if (v && v.running && !v.wrapper) return { ok: false, status: 409, error: 'legacy' };
    const st = m.state.slots[id] || (m.state.slots[id] = {});
    let target = null;
    if (v && v.running && !m.cfg.dryRun) {
      target = await verifyTarget({ cfg: m.cfg, slot, st, query: m.procQuery, readSession: m.restarter.readSession });
      if (!target.ok) return { ok: false, status: 409, error: target.why };
    }
    // 예약해 둔 것은 끄기 전에 거둔다 (재시작 · 켜기 · 전환 전 압축 · 다시 뜨기 확인) — 끈 claude 를 래퍼가 다시 띄우지 않게 · 다음에 켤 때 그때의 목표로 뜬다
    m.restarter.drop(id);
    delete st.restartIntent;
    delete st.preCompact;
    st.compactWatch = null;
    st.needsCheck = false;
    // 꺼 둠을 먼저 적는다 — 끄는 사이에 오는 탭(재부팅 · 배치 직후)도 claude 를 띄우지 않고 기다린다 (실행 계획 · launchplan.js)
    const wasParked = !!slot.parked;
    if (!wasParked) m.slots = saveSlots(m.cfg, m.slots.map((s) => (s.id === id ? withParked(s, true) : s)));
    let stopped = false;
    if (target) {
      st.offIntent = { requestedAt: m.now() }; // 끄기로 끈 것 — 「바로 끝남」이 아니다 (wrappers.js) · 의도는 남기지 않는다 → 래퍼는 평소 프롬프트(래퍼 탭은 「세션 종료됨」)
      try {
        await m.restarter.kill(target.pid);
        stopped = true;
      } catch (e) {
        delete st.offIntent;
        if (!wasParked) m.slots = saveSlots(m.cfg, m.slots.map((s) => (s.id === id ? withParked(s, false) : s)));
        m.events.append({ kind: 'restart', level: 'warn', action: '끄기 실패', slot: id, text: String(e.code || 'error').slice(0, 40) });
        m.save();
        return { ok: false, status: 500, error: 'kill' };
      }
    }
    if (log) m.events.append({ kind: 'restart', action: '끄기', slot: id, text: m.cfg.dryRun && v && v.running ? 'dry-run' : '' });
    m.save();
    m.kick();
    return { ok: true, stopped };
  }

  /** 전체 끄기 (SPEC 12.4): 끌 수 있는 세션을 모두 끈다 — 보호 슬롯 · 기존 탭 · 이미 꺼 둔 것(닫을 탭도 없음)은 빼고 · 작업 중이어도 끈다 (확인 창이 알린다)
   *  한꺼번에 한다 (대상 확인 · 끄기가 세션마다 1초쯤이라 하나씩 하면 오래 걸린다) · 로그는 한 줄 · 안 된 것은 슬롯마다 경고
   *  idleSeen: 모두 쉬는 줄 알고 연 확인 창 — 다시 보고 그새 일을 시작한 대상이 있으면 아무것도 끄지 않는다 (409 busy · ifStillIdle 과 같다) */
  async offAll({ group, idleSeen = false } = {}) {
    const m = this.m;
    if (idleSeen) await m.tick();
    const pool = this.scoped(group);
    if (!pool) return { ok: false, status: 404, error: 'group' };
    const targets = pool.filter((s) => {
      const v = m.viewById(s.id);
      return v && !s.protected && !(v.running && !v.wrapper) && (v.running || !s.parked); // 떠 있는 것 · 꺼졌는데 꺼 둔 것은 아닌 것 (오는 중인 탭 포함)
    });
    if (idleSeen && targets.some((s) => m.viewById(s.id).busy)) return { ok: false, status: 409, error: 'busy' };
    const results = await Promise.all(targets.map((s) => this.off(s.id, { log: false }).catch((e) => ({ ok: false, error: String((e && e.code) || 'error') }))));
    const done = targets.filter((_, i) => results[i].ok);
    const failed = targets.map((s, i) => ({ id: s.id, error: results[i].error })).filter((_, i) => !results[i].ok);
    if (done.length) m.events.append({ kind: 'restart', action: `${group || '전체'} 끄기`, text: `${done.map((s) => s.title).join(' ')}${m.cfg.dryRun ? ' · dry-run' : ''}` });
    for (const f of failed) m.events.append({ kind: 'restart', level: 'warn', action: '끄기 안 됨', slot: f.id, text: String(f.error || '').slice(0, 40) });
    return { ok: true, done: done.map((s) => s.id), failed };
  }

  /** 전체 켜기 (SPEC 12.4): 꺼진 세션을 모두 켠다 (꺼 둔 것도 푼다) · 같은 대화로 — 탭이 없는 것들은 재시작기가 슬롯 순서대로 한 번에 띄운다 · 로그는 한 줄 */
  onAll({ group } = {}) {
    const m = this.m;
    const pool = this.scoped(group);
    if (!pool) return { ok: false, status: 404, error: 'group' };
    const done = [];
    const failed = [];
    for (const s of pool) {
      const v = m.viewById(s.id);
      if (!v || v.running || m.restarter.startingOf(s.id)) continue;
      const r = this.on(s.id, { log: false });
      if (r.ok) done.push(s);
      else failed.push({ id: s.id, error: r.error });
    }
    if (done.length) m.events.append({ kind: 'restart', action: `${group || '전체'} 켜기`, text: done.map((s) => s.title).join(' ') });
    for (const f of failed) m.events.append({ kind: 'restart', level: 'warn', action: '켜기 안 됨', slot: f.id, text: String(f.error || '').slice(0, 40) });
    return { ok: true, done: done.map((s) => s.id), failed };
  }

  /** 켜기 (SPEC 12.4): 꺼진 세션을 띄운다 · 꺼 둔 것이면 푼다
   *  띄우는 일은 재시작기가 다음 점검에서 한다 — 그때의 탭 유무로 정한다 (탭이 없으면 작업 창에 새 탭 · 있으면 그 탭에서 · restarter.js)
   *  newConversation: 지난 대화를 잇지 않고 새 대화로 (아는 ID · 기록 없음 → --session-id · SPEC 6.4) */
  on(id, { newConversation = false, log = true } = {}) {
    const m = this.m;
    const slot = m.slots.find((s) => s.id === id);
    if (!slot) return { ok: false, status: 404, error: 'slot' };
    const v = m.viewById(id);
    if (!v) return { ok: false, status: 409, error: 'starting' }; // 첫 점검 전
    if (v.running) return { ok: false, status: 409, error: 'running' };
    // 띄우는 중 (켜기를 눌렀거나 다른 길로 탭을 띄웠다): 또 띄우면 탭이 둘이 된다 · 새 대화로 켜기는 이미 옛 대화로 뜨는 중이라 받지 않는다 (코드 리뷰 2026-11-26)
    const st = m.state.slots[id] || (m.state.slots[id] = {});
    if (m.restarter.startingOf(id)) {
      if (newConversation) return { ok: false, status: 409, error: 'starting' };
      // 오는 중인 탭이 꺼 둔 슬롯의 것이면 (재부팅 · 배치 직후) 꺼 둠만 푼다 → 그 탭이 닿으면 그대로 뜬다 (탭을 하나 더 띄우지 않는다)
      if (!slot.parked) return { ok: true, already: true };
      m.slots = saveSlots(m.cfg, m.slots.map((s) => (s.id === id ? withParked(s, false) : s)));
      if (log) m.events.append({ kind: 'restart', action: '켜기', slot: id, text: '' });
      m.save();
      return { ok: true };
    }
    delete st.offIntent;
    if (st.stopIntent) {
      // 닫는 중인 탭 (탭 다시 만들기 등): 조금 기다리게 한다 · 오래 남은 종료 의도는 닫히지 않은 탭이다 (그 탭에서 다른 프로그램이 도는 중) → 거두고 그 탭에서 띄운다
      if (v.tab && m.now() - st.stopIntent.requestedAt < CLOSE_WAIT_MS) return { ok: false, status: 409, error: 'closing' };
      delete st.stopIntent;
    }
    if (slot.parked) m.slots = saveSlots(m.cfg, m.slots.map((s) => (s.id === id ? withParked(s, false) : s)));
    if (newConversation) st.sessionId = newSessionId();
    st.needsCheck = false;
    m.restarter.start(id);
    if (log) m.events.append({ kind: 'restart', action: '켜기', slot: id, text: newConversation ? '새 대화' : '' });
    m.save();
    m.kick();
    return { ok: true };
  }

  /** 폴더 추가 (SPEC 12.2): 후보에 있는 폴더만 (서버에서 다시 검사) · slot id 는 서버가 만든다 */
  /** 그 폴더에서 한 대화가 있는지 (폴더 추가 창의 「새 대화」 · SPEC 6.4 · 12.2) */
  hasConversation(dir) {
    return hasConversation(this.m.cfg.claudeHome, path.join(this.m.cfg.workspace, dir));
  }

  /** newConversation: 그 폴더의 지난 대화를 잇지 않고 새 대화로 (다시 만든 작업 폴더 · SPEC 6.4) — 이미 떠 있는 claude 가 있으면 그것을 그대로 본다
   *  create: 새 폴더 (SPEC 12.5 · 사용자 승인 2026-11-25) — dir 은 이름만 · 워크스페이스 바로 아래에 빈 폴더를 만들고 넣는다 · 언제나 새 대화
   *    (같은 이름의 옛 폴더에서 한 대화가 남아 있어도 잇지 않는다) · 다른 값이 틀리면 폴더를 만들기 전에 거절한다 */
  async add({ dir, title, position, model = 'auto', effort = 'auto', autocompact = { enabled: true, window: 'auto' }, ultracode = false, launchNow = true, newConversation = false, create = false }) {
    const m = this.m;
    const cfg = m.cfg;
    if (m.slots.length >= cfg.maxSlots) return { ok: false, status: 409, error: 'max' };
    // 폴더 = 워크스페이스 기준 상대 경로 (`a` · `a/b` · SPEC 12.1) — 새 폴더면 마지막 마디만 새로 (그 이름 규칙 · 12.5)
    if (create) {
      const parts = dirParts(dir);
      if (!parts || !validFolderName(parts[parts.length - 1])) return { ok: false, status: 400, error: 'name' };
      dir = parts.join('/');
    } else {
      const ok = addableDir(cfg, m.slots, dir);
      if (!ok) return { ok: false, status: 400, error: 'dir' };
      dir = ok;
    }
    const t = typeof title === 'string' && title ? title : defaultTitle(dir, m.slots);
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(t)) return { ok: false, status: 400, error: 'title' };
    if (m.slots.some((s) => s.title.toLowerCase() === t.toLowerCase())) return { ok: false, status: 409, error: 'title-taken' };
    if (!MODEL_POLICIES.includes(model) || !EFFORT_POLICIES.includes(effort) || !cfg.autocompactWindows.includes(autocompact.window)) return { ok: false, status: 400, error: 'value' };
    if (create) {
      if (cfg.dryRun) return { ok: false, status: 409, error: 'dry-run' }; // dry-run 은 바깥을 바꾸지 않는다
      // 관리 중인 슬롯의 폴더 이름이면 만들지 않는다 (그 폴더가 지워져 있어도 — 만든 뒤 후보 검사에서 거절되면 폴더만 남는다 · 코드 리뷰 2026-11-26)
      if (m.slots.some((s) => (normRel(s.dir) || s.dir).toLowerCase() === dir.toLowerCase())) return { ok: false, status: 409, error: 'exists' };
      const made = createFolder(cfg, dir);
      if (!made.ok) {
        if (made.error === 'mkdir') m.events.append({ kind: 'settings', level: 'warn', action: '새 폴더 실패', text: `${dir} · ${made.code}` });
        return { ok: false, status: made.error === 'exists' ? 409 : made.error === 'name' || made.error === 'parent' ? 400 : 500, error: made.error };
      }
      // 만든 폴더도 같은 검사를 거친다 (진짜 폴더 · 워크스페이스 안 · SPEC 12.1) — 아니면 넣지 않는다 (폴더는 그대로 둔다)
      if (!addableDir(cfg, m.slots, dir)) return { ok: false, status: 400, error: 'dir' };
    }
    const base = dir.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 36) || 'slot';
    let id = base;
    for (let n = 2; m.slots.some((s) => s.id.toLowerCase() === id.toLowerCase()); n++) id = `${base}-${n}`;
    const pos = Number.isInteger(position) ? Math.min(Math.max(position, 1), m.slots.length + 1) : m.slots.length + 1;
    const list = [...m.slots];
    // 바로 띄우지 않고 넣으면 꺼 둔 세션이다 — 켜기를 누를 때까지 재부팅 · 배치로도 뜨지 않는다 (SPEC 12.2 · 12.4)
    list.splice(pos - 1, 0, newSlot({ id, title: t, dir, order: pos, model, effort, autocompact, ultracode: !!ultracode, parked: !launchNow }, m.now()));
    m.slots = saveSlots(cfg, list.map((s, i) => ({ ...s, order: i + 1 })));
    const dirAbs = normDir(path.join(cfg.workspace, dir));
    const already = readSessionFiles(cfg.claudeHome).entries.some((e) => e.entrypoint === 'cli' && normDir(e.cwd) === dirAbs && pidExists(e.pid));
    const fresh = (!!newConversation || create) && !already;
    // 아는 ID 인데 기록이 없으면 그 ID 로 --session-id (SPEC 6.4) — 폴더의 지난 대화를 찾지 않는다
    if (fresh) (m.state.slots[id] || (m.state.slots[id] = {})).sessionId = newSessionId();
    m.events.append({ kind: 'settings', action: '추가', slot: id, text: `${dir} · ${pos}번째${create ? ' · 새 폴더' : fresh ? ' · 새 대화' : ''}${launchNow ? '' : ' · 꺼 둠'}` });
    m.save();
    let launched = false;
    if (launchNow && already) m.events.append({ kind: 'restart', action: '띄우기 안 함', slot: id, text: '이미 떠 있음' });
    if (launchNow && !already) {
      const slot = m.slots.find((s) => s.id === id);
      const r = await m.launch(cfg, [slot]);
      if (!r.dryRun) {
        (m.state.slots[id] || (m.state.slots[id] = {})).launchReason = 'add';
        launched = true;
      }
      m.events.append({ kind: 'restart', action: '띄우기', slot: id, text: r.dryRun ? 'dry-run' : '' });
    }
    return { ok: true, id, launched };
  }

  /** 묶음 (SPEC 12.7 · 사용자 승인 2026-11-28): name 으로 slots 를 묶는다 — 묶음은 슬롯마다 하나 (다른 묶음에 있던 것은 옮겨진다)
   *  old = 고치는 묶음 (이름을 바꾸거나 · 빠진 세션을 뺀다) · name null = old 를 푼다 · 세션 · 탭은 건드리지 않는다 (목록 값만) */
  setGroup({ name, slots: ids, old = null }) {
    const m = this.m;
    if (name !== null && !validGroupName(name)) return { ok: false, status: 400, error: 'name' };
    if (old !== null && !m.slots.some((s) => s.group === old)) return { ok: false, status: 404, error: 'group' };
    if (name === null && old === null) return { ok: false, status: 400, error: 'name' };
    const known = new Set(m.slots.map((s) => s.id));
    if (!Array.isArray(ids) || new Set(ids).size !== ids.length || !ids.every((id) => known.has(id)) || (name !== null && !ids.length)) return { ok: false, status: 400, error: 'slots' };
    if (name !== null && name !== old && m.slots.some((s) => s.group === name)) return { ok: false, status: 409, error: 'exists' };
    const drop = (s) => {
      const { group: _was, ...rest } = s;
      return rest;
    };
    m.slots = saveSlots(
      m.cfg,
      m.slots.map((s) => {
        if (name !== null && ids.includes(s.id)) return { ...s, group: name };
        if (s.group !== undefined && (s.group === old || s.group === name)) return drop(s);
        return s;
      }),
    );
    if (name === null) m.events.append({ kind: 'settings', action: '묶음 풀기', text: old });
    else m.events.append({ kind: 'settings', action: '묶음', text: `${name}${old && old !== name ? ` (${old})` : ''} · ${m.slots.filter((s) => s.group === name).map((s) => s.title).join(' ')}` });
    m.kick();
    return { ok: true };
  }

  /** 순서 바꾸기 (SPEC 12.6 · 사용자 승인 2026-11-28): order = 모든 슬롯 id 를 새 차례대로 (빠지거나 · 겹치거나 · 모르는 id 면 거절)
   *  목록 · 화면 번호만 바뀐다. 떠 있는 탭은 옮기지 않는다 (WT 명령줄로는 탭을 옮길 수 없다 · v0.26) — 탭 순서는 다음 탭 다시 만들기 · 재부팅 · 교체 때 */
  reorder(order) {
    const m = this.m;
    const byId = new Map(m.slots.map((s) => [s.id, s]));
    if (!Array.isArray(order) || order.length !== m.slots.length || new Set(order).size !== order.length || !order.every((id) => byId.has(id))) return { ok: false, status: 400, error: 'order' };
    if (order.every((id, i) => m.slots[i].id === id)) return { ok: true, changed: false };
    m.slots = saveSlots(m.cfg, order.map((id, i) => ({ ...byId.get(id), order: i + 1 })));
    m.events.append({ kind: 'settings', action: '순서', text: m.slots.map((s) => s.title).join(' ') });
    m.kick();
    return { ok: true, changed: true };
  }

  /** 탭이 없는 슬롯을 띄운다 (SPEC 11 「빠진 세션 띄우기」 · 기동 때) — 이미 떠 있는 것(세션 · 래퍼)은 다시 띄우지 않는다 */
  async launchMissing(reason = 'missing') {
    const m = this.m;
    const snap = m.snap || (await m.tick());
    const missing = m.slots.filter((s) => {
      const v = snap.slots.find((x) => x.id === s.id);
      // 탭이 없는 슬롯 — 꺼 둔 것도 탭 자리는 연다 (claude 는 안 뜬다 · 실행 계획이 기다림 · SPEC 12.4) · 켜는 중(방금 띄운 탭이 아직 안 닿음)은 또 띄우지 않는다 (같은 대화에 탭이 둘 · 코드 리뷰 2026-11-26)
      return v && !v.tab && !m.restarter.startingOf(s.id);
    });
    if (!missing.length) return { launched: [] };
    const names = missing.map((s) => s.title).join(' ');
    if (!m.cfg.dryRun) {
      // 래퍼가 묻기 전에 적어 둔다 (기동 때 띄운 것이면 「재부팅 후 이어서 진행」을 볼 수 있게)
      for (const s of missing) (m.state.slots[s.id] || (m.state.slots[s.id] = {})).launchReason = reason;
      m.save();
    }
    const r = await m.launch(m.cfg, missing);
    if (r.dryRun) {
      m.events.append({ kind: 'restart', action: '띄우기', text: `dry-run · ${names}` });
      return { launched: [], dryRun: true, would: missing.map((s) => s.id) };
    }
    m.events.append({ kind: 'restart', action: '띄우기', text: names });
    return { launched: missing.map((s) => s.id) };
  }
}

module.exports = { SlotActions };
