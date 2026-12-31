'use strict';
/* 대시보드 슬롯 동작 (SPEC 6.5 · 8 · 11 · 12 · 14.2): 설정 · 재시작 (하나 · 전체) · 지금 압축 · 빼기 · 추가 · 묶음 · 순서 · 빠진 세션 띄우기
 * 켜기 · 끄기는 slot-power.js
 * API(server/api.js)가 값을 검사한 뒤 부른다 — 여기서도 한 번 더 본다 (폴더는 후보에서만 · id 는 서버가 만든다)
 * 폴더와 대화 기록은 어떤 경우에도 지우지 않는다 (SPEC 12)
 * 꺼 둠 (SPEC 12.4 · slots.json 의 parked): 대시보드에서 끈 세션 · 바로 띄우지 않고 넣은 폴더 — 켜기 전까지 스스로 띄우지 않는다 */
const path = require('node:path');
const { readSessionFiles } = require('../claude/registry.js');
const { normDir, dirParts, normRel } = require('../lib/paths.js');
const { FAMILY_LABEL } = require('../claude/models.js');
const { pidExists } = require('../win/proc.js');
const { hasConversation } = require('../claude/projects.js');
const { newSessionId } = require('../claude/launchspec.js');
const { slotState } = require('./state.js');
const { ifStillIdle, stopAndClose } = require('./slot-power.js');
const { saveSlots, scopeSlots, scopeLabel, scopeError, validGroupName, addableDir, newSlot, validFolderName, createFolder, normAc } = require('../slots.js');
const { MODEL_POLICIES, EFFORT_POLICIES, IDLE_COMPACT } = require('../config.js');

/** 탭 이름 기본값: 폴더의 마지막 마디 · 이미 있으면 「위 마디-마지막 마디」 (여러 단계 폴더에서 같은 이름이 흔하다 · 예: app) */
function defaultTitle(dir, slots) {
  const parts = dir.split('/');
  const last = parts[parts.length - 1];
  const taken = (t) => slots.some((s) => s.title.toLowerCase() === t.toLowerCase());
  if (!taken(last) || parts.length < 2) return last;
  return `${parts[parts.length - 2]}-${last}`;
}

const POLICY_LABEL = { auto: '자동', ...FAMILY_LABEL };
const acText = (ac) => (ac.enabled ? `켜짐 · ${ac.window}` : '꺼짐');
const IDLE_TEXT = { on: '20만부터', '100k': '10만부터', off: '끔' }; // 쉴 때 압축 (SPEC 6.6)
const idleOf = (ac) => normAc(ac).idle;

/** 「지금」 적용이 하던 일을 끊나: 다시 띄워야 하는 세션이 작업 중일 때만 — 명령을 넣는 세션(v.live)은 작업 중에도 끊지 않고 넣는다 (SPEC 8.3 · 2026-12-31) */
const cutsNow = (v) => !!v && v.busy && !v.live;

class SlotActions {
  /** m: 감시(monitor) — cfg · slots(바꾸면 다시 넣는다) · state · tabOrder(탭 자리) · events · now · save · kick · tick · look · snap · viewById · launch · restarter · mode(전체 모델) · nudger(빼기) · hooks(빼기 — 넣어 둔 압축 훅)
   *  (빼기의 세션 끄기 · 쉬는지 다시 보기는 slot-power.js 함수에 m 을 넘긴다) */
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
    const st = slotState(m.state, id);
    st.pendingReason = `설정 변경(${parts.join(' · ')})`;
    delete st.pendingResume; // 앞서 모드 전환이 정해 둔 것(복귀 때는 보내지 않음)은 새 이유에 맞지 않는다 → 설정(이어서 진행)을 따른다 (SPEC 9)
    st.applyWhen = apply === 'now' ? 'now' : 'idle';
    st.applyBy = 'user'; // 사용자가 바꾼 것 — 재시작 횟수 제한에서 뺀다 (쉴 때 적용도 · restarter.js)
    m.restarter.cancel(id, { now: apply === 'now' });
    // 모델이 그대로면 명령을 넣는 세션에는 언제든 바로 들어간다 (when.js) — 「쉴 때」라고 적지 않는다
    const v = m.viewById(id);
    const when = apply === 'now' ? '지금' : v && v.live && next.model === old.model ? '' : '쉴 때';
    if (log) m.events.append({ kind: 'settings', action: '설정', slot: id, text: [...parts, when].filter(Boolean).join(' · ') });
    m.save();
    m.kick(); // 쉴 때 적용도 바로 본다 — 이미 충분히 쉰 세션은 다음 점검을 기다리지 않고 다시 뜬다
    return { ok: true, changed: true };
  }

  /** 전체 설정 (SPEC 6.5 · 14.4 · 2026-11-23 모델 · 11-26 effort · 자동 압축까지): 모든 슬롯(또는 묶음 하나)을 한 번에 — 준 칸만 바꾸고 안 준 칸은 그대로
   *  적용은 슬롯 하나와 같다 (쉴 때 · 지금) · 문맥이 크면 먼저 압축 (8.2 · 재시작기) · 로그는 한 줄
   *  idle = 쉴 때 압축만 바꿀 때 (자동 압축 켬 · 기준은 세션마다 그대로)
   *  모델 (SPEC 7.2 · 사용자 요청 2026-11-30): 모든 세션에 모델을 고르면 계기판의 모델 고르기와 같은 일이다 — 슬롯은 모두 「자동」으로 두고 모드를 그 모델로 바꾼다
   *  (세션마다 고정하면 계기판의 모델과 따로 놀고 · 고정 Fable 은 한도 때 자동 전환이 안 된다 · FINDINGS 10.35) · 묶음이 일부일 때만 세션마다 정한다
   *  Fable 로 갈 때는 계기판과 같이 먼저 확인한다 (probe) — 막혀 있으면 아무것도 바꾸지 않는다 (409 fable · 「그래도 복귀」는 계기판에서) */
  async updateAllSettings({ model, effort, autocompact, idle, ultracode, apply = 'idle', group, idleSeen = false } = {}) {
    const m = this.m;
    const pool = scopeSlots(m.slots, group); // group = 범위 (없으면 전체 · 묶음 이름 · { ids } 고른 세션들 · SPEC 12.8)
    if (!pool) return { ok: false, status: 404, error: scopeError(group) };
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
    if (idleSeen && apply === 'now') {
      await m.look(); // 모두 쉬는 줄 알고 누른 「지금」 — 그새 일을 시작한 세션이 있으면 아무것도 바꾸지 않는다 (화면이 경고를 붙여 다시 묻는다)
      if (ids.some((id) => cutsNow(m.viewById(id)))) return { ok: false, status: 409, error: 'busy' };
    }
    for (const id of ids) {
      const s = pool.find((x) => x.id === id);
      this.updateSettings(id, { model, effort, autocompact: touchAc ? acFor(s) : undefined, ultracode, apply, log: false });
    }
    if (ids.length) {
      const ac = autocompact ? normAc(autocompact) : null;
      const idleNew = idle ?? (autocompact && autocompact.idle);
      const what = [model !== undefined && `모델 ${POLICY_LABEL[toMode || model]}`, effort !== undefined && `effort ${effort === 'auto' ? '자동' : effort}`, ac && `자동 압축 ${acText(ac)}`, idleNew && `쉴 때 압축 ${IDLE_TEXT[idleNew]}`, ultracode !== undefined && `Ultracode ${ultracode ? '켬' : '끔'}`].filter(Boolean).join(' · ');
      m.events.append({ kind: 'settings', action: `${scopeLabel(group)} 설정`, text: `${what} · 세션 ${ids.length}개 · ${apply === 'now' ? '지금' : '쉴 때'}` });
      m.save();
    }
    // 모드는 슬롯을 「자동」으로 돌린 뒤에 바꾼다 — 따로 정해 둔 세션도 같은 전환으로 간다 (이유 · 이어서 진행 메시지가 다른 세션과 같다) · 사이에 점검이 끼지 않는다
    if (switching) await m.mode.manual(toMode, { force: true, when: apply });
    return { ok: true, changed: ids, ...(toMode ? { mode: m.state.mode } : {}) };
  }

  /** 재시작 · 지금 압축 (SPEC 8 · 8.1): 사용자가 누른 것 — 횟수 제한에서 뺀다 · idleSeen 이면 다시 보고 정한다 (Promise · slot-power.js ifStillIdle) */
  requestRestart(id, { now = false, compact = false, idleSeen = false } = {}) {
    if (idleSeen) return ifStillIdle(this.m, id, () => this.requestRestart(id, { now, compact }));
    const m = this.m;
    const v = m.viewById(id);
    if (!v) return { ok: false, status: 404, error: 'slot' };
    // 탭 없이 백그라운드에서만 도는 대화(bg only · SPEC 10.5)도 받는다 — 멈추고 새 탭에서 잇는다 (restarter.js)
    if ((!v.tab && v.bg !== 'only') || (v.running && !v.wrapper)) return { ok: false, status: 409, error: v.running ? 'legacy' : 'no-tab' };
    if (compact && v.compacting) return { ok: true, already: true }; // 이미 압축 중 — 끊고 또 하지 않는다 (전체 압축이 빼는 것과 같다)
    // 이어서 진행 메시지는 설정(이어서 진행 · SPEC 9)을 따른다 — 끄는 순간에 정한다 (restarter.js bySetting)
    // 압축: 모델이 바뀌기를 기다리는 세션이면 지금 모델로 (전환 전 압축으로 삼는다 · restarter.js compactJob) · 재시작은 바꾼 설정을 적용한다
    const job = m.restarter.enqueue({ slot: id, reason: compact ? '압축' : '수동 재시작', ...(compact ? m.restarter.compactJob(v) : { bySetting: true, restart: true }), when: now ? 'now' : 'idle', user: true });
    m.kick();
    return { ok: true, queued: job.id, when: job.when };
  }

  /** 전체 재시작 (SPEC 8 · 14.4 · 사용자 요청 2026-11-30): 관리 탭으로 떠 있는 세션을 모두 다시 띄운다 — 세션 하나의 재시작과 같다 (사용자가 누른 것 · 이어서 진행은 설정대로)
   *  쉬는 세션은 바로 · 작업 중인 세션은 when 대로 (idle = 쉴 때 · now = 지금 끊고) · 꺼진 세션 · 기존 탭은 빼고 · 보호 슬롯도 한다 (끄는 것이 아니다) · 로그는 한 줄
   *  compact = 전체 압축 (SPEC 8.1 · 같은 날): 세션 하나의 「지금 압축」을 모두에 — 이미 압축 중인 세션 · 한도로 멈춘 세션(압축이 실패한다)은 뺀다 */
  async restartAll({ when = 'idle', group, compact = false } = {}) {
    const m = this.m;
    const pool = scopeSlots(m.slots, group);
    if (!pool) return { ok: false, status: 404, error: scopeError(group) };
    await m.look(); // 작업 중 · 쉼이 그새 바뀌었을 수 있다 (마지막 점검은 몇 초 전 것 · commands.js 와 같다)
    const targets = pool.filter((s) => {
      const v = m.viewById(s.id);
      return v && (v.tab || v.bg === 'only') && v.running && v.wrapper && !(compact && (v.compacting || v.stopped));
    });
    if (!targets.length) return { ok: false, status: 409, error: 'none' };
    const waiting = targets.filter((s) => when !== 'now' && m.viewById(s.id).busy).map((s) => s.id);
    for (const s of targets) m.restarter.enqueue({ slot: s.id, reason: compact ? '압축' : '수동 재시작', ...(compact ? m.restarter.compactJob(m.viewById(s.id)) : { bySetting: true, restart: true }), when: waiting.includes(s.id) ? 'idle' : 'now', user: true });
    m.events.append({ kind: 'restart', action: `${scopeLabel(group)} ${compact ? '압축' : '재시작'}`, text: `${targets.map((s) => s.title).join(' ')}${waiting.length ? ` · 쉴 때 ${waiting.length}` : ''}` });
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
    const st = slotState(m.state, id);
    let stopped = false;
    if (stopSession && v && v.tab) {
      if (v.running && !v.wrapper) return { ok: false, status: 409, error: 'legacy' };
      const r = await stopAndClose(m, slot, v, st, { kind: 'settings', failAction: '빼기 실패' });
      if (!r.ok) return r; // 못 껐으면 목록에서도 빼지 않는다
      stopped = r.stopped;
    }
    m.restarter.drop(id);
    // 셸 탭 (SPEC 10): 종료 의도를 전하려면 그 탭의 셸을 알아야 한다 → 의도와 함께 남긴다
    const shell = st.stopIntent && Number.isInteger(st.shellPid) && st.shellStart ? { shellPid: st.shellPid, shellStart: st.shellStart, wrapperPid: st.wrapperPid || null } : {};
    m.state.slots[id] = st.stopIntent ? { stopIntent: st.stopIntent, ...shell } : {};
    m.slots = saveSlots(m.cfg, m.slots.filter((s) => s.id !== id));
    if (m.hooks) m.hooks.forget(slot); // 그 폴더에 넣어 둔 압축 훅 (SPEC 8.4)
    m.events.append({ kind: 'settings', action: '빼기', slot: id, text: [stopSession ? '세션도 종료' : '목록에서만', m.cfg.dryRun && stopSession ? 'dry-run' : null].filter(Boolean).join(' · ') });
    m.save();
    if (stopped) await m.nudger.poke(id).catch(() => {}); // 평소 프롬프트에 있는 셸 탭이면 바로 전한다 (아니면 아무것도 안 한다)
    return { ok: true, stopped };
  }

  /** 그 폴더에서 한 대화가 있는지 (폴더 추가 창의 「새 대화」 · SPEC 6.4 · 12.2) */
  hasConversation(dir) {
    return hasConversation(this.m.cfg.claudeHome, path.join(this.m.cfg.workspace, dir));
  }

  /** 폴더 추가 (SPEC 12.2): 후보에 있는 폴더만 (서버에서 다시 검사) · slot id 는 서버가 만든다
   *  newConversation: 그 폴더의 지난 대화를 잇지 않고 새 대화로 (다시 만든 작업 폴더 · SPEC 6.4) — 이미 떠 있는 claude 가 있으면 그것을 그대로 본다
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
    const already = readSessionFiles(cfg.claudeHome).entries.some((e) => e.entrypoint === 'cli' && e.kind !== 'bg' && normDir(e.cwd) === dirAbs && pidExists(e.pid)); // 백그라운드 세션(· 미리 띄워 둔 빈 세션)은 탭의 세션이 아니다
    const fresh = (!!newConversation || create) && !already;
    // 아는 ID 인데 기록이 없으면 그 ID 로 --session-id (SPEC 6.4) — 폴더의 지난 대화를 찾지 않는다
    if (fresh) slotState(m.state, id).sessionId = newSessionId();
    m.events.append({ kind: 'settings', action: '추가', slot: id, text: `${dir} · ${pos}번째${create ? ' · 새 폴더' : fresh ? ' · 새 대화' : ''}${launchNow ? '' : ' · 꺼 둠'}` });
    m.save();
    let launched = false;
    if (launchNow && already) m.events.append({ kind: 'restart', action: '띄우기 안 함', slot: id, text: '이미 떠 있음' });
    if (launchNow && !already) {
      const slot = m.slots.find((s) => s.id === id);
      const r = await m.launch(cfg, [slot]);
      if (!r.dryRun) {
        slotState(m.state, id).launchReason = 'add';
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
   *  목록 · 화면 번호가 바뀌고, 떠 있는 탭도 그 순서로 옮긴다 (손이 멎으면 · tab-order.js · SPEC 14.16) */
  reorder(order) {
    const m = this.m;
    const byId = new Map(m.slots.map((s) => [s.id, s]));
    if (!Array.isArray(order) || order.length !== m.slots.length || new Set(order).size !== order.length || !order.every((id) => byId.has(id))) return { ok: false, status: 400, error: 'order' };
    if (order.every((id, i) => m.slots[i].id === id)) return { ok: true, changed: false };
    m.slots = saveSlots(m.cfg, order.map((id, i) => ({ ...byId.get(id), order: i + 1 })));
    m.events.append({ kind: 'settings', action: '순서', text: m.slots.map((s) => s.title).join(' ') });
    m.tabOrder.want();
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
      for (const s of missing) slotState(m.state, s.id).launchReason = reason;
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

module.exports = { SlotActions, cutsNow };
