/* 동작 (SPEC 14.4 · 18.1): 서버에 보내고 토스트 · 되돌리기 어려운 것은 먼저 확인 창
 * 확인 창의 경고만 문장 예외 (DESIGN 2.1) · 보내고 나면 바로 · 1초 · 3초 뒤에 다시 읽는다 (pollSoon)
 * 슬롯을 넣고 · 빼고 · 켜고 · 끄는 동작은 actions-slots.js (파일 하나 500줄까지) */
import { ui, data, POLICY, WIN, RESUME_RS, modelName, policyName, slotOf, scopeName, scopeSlots, scopeWhole } from './state.js';
import { esc, tokens, runFor } from './fmt.js';
import { postJson, poll, pollSoon, loadEvents } from './api.js';
import { render, openLayer, closeLayer, renderLayer, toast } from './frame.js';
import { cmdTargets, restartTargets, compactTargets, IDLE_NAME } from './screens/menus.js';
import { KEEP } from './dialogs.js';

/** 자동 압축 ↔ 한 줄 고르기 값 (auto · 200k · 500k · 1m · off — 설정 창 셋 · PC 표의 고르기 칸이 같이 쓴다)
 *  idle = 쉴 때 압축 (on · 100k · off · SPEC 6.6) — 안 주면 보내지 않는다 (서버가 그 세션 것 그대로) */
export const acKey = (ac) => (ac && ac.enabled === false ? 'off' : (ac && ac.window) || 'auto');
export const idleKey = (ac) => (ac && ac.idle) || 'on';
export const acOf = (k, idle) => ({ ...(k === 'off' ? { enabled: false, window: 'auto' } : { enabled: true, window: k }), ...(idle ? { idle } : {}) });

/** 보내고 결과를 알린다 — 창이 열려 있으면 그동안 막고, 되면 닫는다 · failText 는 글자 또는 (응답) => 글자 */
export async function act(promise, okText, failText) {
  if (ui.layer) {
    ui.layer.busy = true;
    renderLayer();
  }
  let r;
  try {
    r = await promise;
  } catch {
    r = { ok: false, body: {} };
  }
  if (ui.layer) ui.layer.busy = false;
  if (r.ok) {
    if (ui.layer) closeLayer();
    if (okText) toast(okText);
  } else {
    if (ui.layer) renderLayer();
    toast((typeof failText === 'function' ? failText(r) : failText) || '실패');
  }
  pollSoon();
  return r;
}

/* ───── 화면 ───── */

export function setLogKind(kind) {
  ui.logKind = kind;
  data.events = null;
  data.eventsMore = [];
  data.eventsEnd = false;
  render(true);
  poll();
}

export function moreEvents() {
  loadEvents(true)
    .then(() => render(true))
    .catch(() => {});
}

export function setTheme(t) {
  if (window.csmTheme) window.csmTheme.set(t);
  render(true);
}

/* ───── 켜고 끄기: 누르는 즉시 그 모양으로 그리고 보낸다 (실패하면 다음 새로 읽기가 되돌린다) ───── */

export function setAutoSwitch(on) {
  data.status.mode.autoSwitch = on;
  render(true);
  act(postJson('api/auto-switch', { enabled: on }), `자동 전환 · ${on ? '켬' : '끔'}`, '실패');
}

export function setResumeOnBoot(on) {
  data.status.settings.resumePromptOnBoot = on;
  render(true);
  act(postJson('api/settings', { resumePromptOnBoot: on }), `재부팅 후 이어서 진행 · ${on ? '켬' : '끔'}`, '실패');
}

/** 이어서 진행 (SPEC 9): 모두 · 끊긴 세션 · 없음 */
export function setResumeOnRestart(v) {
  const it = RESUME_RS.find(([k]) => k === v);
  if (!it || data.status.settings.resumeOnRestart === v) return;
  data.status.settings.resumeOnRestart = v;
  render(true);
  act(postJson('api/settings', { resumeOnRestart: v }), `이어서 진행 · ${it[1]}`, '실패');
}

/** 한도 때 모델 (SPEC 7.3): Fable 한도에 걸리면 갈 모델 — Opus · Sonnet */
export function setFallbackModel(v) {
  const m = data.status.mode;
  if (!(m.fallbacks || []).includes(v) || m.fallback === v) return;
  m.fallback = v;
  render(true);
  act(postJson('api/settings', { fallbackModel: v }), `한도 때 모델 · ${modelName(v)}`, '실패');
}

/* ───── 작업 명령 (SPEC 18.1) — 재개 · 마치고 중단은 바로 · 즉시 중단은 확인 창 · 전체는 언제나 확인 창 ───── */

const CMD_LABEL = { resume: '작업 재개', finish: '작업 마치고 중단', stop: '작업 즉시 중단' };
const STOP_WARN = '<span class="st-bad">하던 응답 · 도구 실행 끊김</span>';

export function sendCmd(id, cmd) {
  const v = slotOf(id);
  if (!v) return;
  const send = (confirm) => act(postJson(`api/slots/${encodeURIComponent(id)}/command`, { cmd, ...(confirm ? { confirm: true } : {}) }), `${CMD_LABEL[cmd]} · ${v.title}`, (r) => `${CMD_LABEL[cmd]} 안 함 · ${(r.body && r.body.error) || '실패'}`);
  if (cmd !== 'stop') return send(false);
  openLayer({ kind: 'confirm', title: `${v.title} 작업 즉시 중단`, detail: `${STOP_WARN}${v.ask ? ' · 질문 창 닫힘' : ''}`, ok: '중단', danger: true, run: () => send(true) });
}

/** 전체 작업 명령 (SPEC 18.1 · 14.4): 「전체」 메뉴의 줄마다 — 보낼 세션 이름 · 즉시 중단이면 경고 (전체는 언제나 확인 창) */
export function confirmBulkCmd(k) {
  const list = cmdTargets(k);
  if (!list.length) {
    toast('보낼 세션 없음');
    return;
  }
  const g = scopeName(); // 묶음을 보고 있으면 그 묶음만 (SPEC 12.7)
  const head = g || '전체';
  openLayer({
    kind: 'confirm',
    title: `${head} ${CMD_LABEL[k]}`,
    detail: `${list.map((v) => esc(v.title)).join(' · ')}${k === 'stop' ? `<br>${STOP_WARN}` : ''}`,
    ok: k === 'resume' ? '재개' : '중단',
    danger: k === 'stop',
    run: () => act(postJson('api/command', { cmd: k, confirm: true, ...(g ? { group: g } : {}) }), `${head} ${CMD_LABEL[k]}`, (r) => `${head} ${CMD_LABEL[k]} 안 함 · ${(r.body && r.body.error) || '실패'}`),
  });
}

/* ───── 세션 ───── */

/* Remote Control 열기 — 안드로이드는 Claude 앱으로 (사용자 요청 2026-11-28 · SPEC 14.8)
 * 크롬은 https 주소를 제 탭에서 열고, 앱을 콕 집어도 https 주소는 앱이 안 받았다 (폰에서 확인 · 지원되는 링크 켜짐)
 * → 앱의 자기 주소 `claude://code/<세션 id>` (Claude 도움말 「Open the Claude mobile app with a link」) 를 앱(com.anthropic.claude)을 콕 집은 intent 로
 * 이 화면은 그대로 · 앱이 없거나 못 받으면 이 탭에서 https 주소 */
const RC_RE = /^https:\/\/claude\.ai\/code\/session_[A-Za-z0-9]+$/;
const ANDROID = /Android/i.test(navigator.userAgent);
const rcIntent = (rc) => `intent://code/${rc.slice(rc.lastIndexOf('/') + 1)}#Intent;scheme=claude;package=com.anthropic.claude;S.browser_fallback_url=${encodeURIComponent(rc)};end`;

/** Remote Control 로 그 세션 열기 (claude.ai/code/session_… · 새 탭 · 안드로이드는 앱) */
export function openRc(id) {
  const v = slotOf(id);
  if (!v || !v.rc || !RC_RE.test(v.rc)) return;
  if (ANDROID) location.href = rcIntent(v.rc);
  else window.open(v.rc, '_blank', 'noopener,noreferrer');
}

export function confirmShellKill(id, pid, start) {
  const v = slotOf(id);
  if (!v) return;
  const x = (v.shells || []).find((s) => s.pid === pid);
  const run = x ? runFor(x.since) : '';
  const what = x ? `${esc(x.shell)} · ${esc(x.what)}${run ? ` · ${run}` : ''}` : `pid <span class="num">${pid}</span>`;
  openLayer({
    kind: 'confirm',
    title: `${v.title} 셸 종료`,
    detail: `${what}<br><span class="st-bad">아래 프로그램도 종료</span>`,
    ok: '종료',
    danger: true,
    run: () => act(postJson(`api/slots/${encodeURIComponent(id)}/shell-kill`, { pid, start, confirm: true }), `셸 종료 · ${v.title}`, (r) => `셸 종료 안 함 · ${(r.body && r.body.error) || '실패'}`),
  });
}

const autoCount = () => data.status.slots.filter((v) => v.model === 'auto' && v.wrapper).length;
const restartDetail = (n) => (n > 0 ? `세션 ${n}개 다시 시작 · 쉴 때부터` : '쉴 때부터');
const preText = (n) => (n ? ` · 먼저 압축 <span class="num">${n}</span>개` : '');
/** 지금 떠 있는 모델과 다른 모델(fam)로 다시 띄울 때 먼저 압축하는가 (SPEC 8.2 · 서버 재시작기 wantsPreCompact 와 같다) */
const preCompactFor = (v, fam) => {
  const pc = data.status.caps.preCompact;
  if (!pc || !v.launched || !v.launched.model || v.launched.model === fam) return false;
  if (!v.running || !v.wrapper || v.stopped) return false;
  if (v.launched.model === 'fable' && data.status.mode.limited) return false; // 한도로 막힌 Fable 로는 압축할 수 없다
  if (v.compacted) return false; // 마지막 응답 뒤에 이미 압축했다
  return !!(v.actual && v.actual.ctx >= pc.minTokens);
};
/** 모델 전환 때 먼저 압축할 「자동」 세션 수 */
const preCompactCount = (fam) => data.status.slots.filter((v) => v.model === 'auto' && preCompactFor(v, fam)).length;
/** 슬롯 모델 → 띄울 모델 (자동 = 지금 모드) */
const familyOf = (policy) => (policy === 'auto' ? data.status.mode.mode : policy);

/** 모델을 따로 정해 둔 세션 (「자동」이 아님 — 모델 전환을 따르지 않는다) */
const fixedText = () => {
  const n = data.status.slots.filter((v) => v.model !== 'auto').length;
  return n ? `<br>고정 세션 <span class="num">${n}</span>개 제외` : '';
};

/** 모델 전환 (SPEC 7.2 · 2026-11-28 아무 모델로나): 「자동」 세션이 쓸 모델을 바꾼다 — 지금 모델이면 아무 일도 없다
 *  Fable 복귀는 서버가 먼저 확인(probe)하고, 막혀 있으면 경고와 「그래도 복귀」 */
export function confirmMode(target) {
  const m = data.status.mode;
  if (!target || target === m.mode || !(m.models || []).includes(target)) return;
  const n = autoCount();
  if (target !== 'fable') {
    const name = modelName(target);
    openLayer({ kind: 'confirm', title: `${esc(name)} 전환`, detail: `${esc(restartDetail(n))}${preText(preCompactCount(target))}${fixedText()}`, ok: '전환', run: () => act(postJson('api/mode', { target, confirm: true }), `전환 · ${name}`, '전환 실패') });
    return;
  }
  const pre = preCompactCount('fable');
  const L = {
    kind: 'confirm',
    title: 'Fable 복귀',
    detail: `${esc(restartDetail(n))}${preText(pre)}${fixedText()}`,
    ok: '복귀',
    run: async () => {
      L.busy = true;
      renderLayer();
      let r;
      try {
        r = await postJson('api/mode', { target: 'fable', confirm: true, force: !!L.force });
      } catch {
        r = { ok: false, body: {} };
      }
      L.busy = false;
      if (r.ok) {
        closeLayer();
        toast('복귀 · Fable');
      } else if (r.body && r.body.probe && !L.force) {
        // probe 가 막힘 · 모름 → 경고와 「그래도 복귀」 (확인 창의 경고만 예외로 문장 · SPEC 7.2)
        L.force = true;
        L.detail = '<span class="st-bad">Fable 아직 막힘</span>';
        L.ok = '그래도 복귀';
        L.danger = true;
        renderLayer();
      } else {
        renderLayer();
        toast('복귀 실패');
      }
      poll();
    },
  };
  openLayer(L);
}

export function confirmRestart(id) {
  const v = slotOf(id);
  if (!v) return;
  const detail = `띄운 프로그램도 종료${v.busy ? ' · <span class="st-bad">작업 중 · 지금 끊김</span>' : ''}`;
  openLayer({ kind: 'confirm', title: `${v.title} 세션 재시작`, detail, ok: '재시작', run: () => act(postJson(`api/slots/${encodeURIComponent(id)}/restart`, { confirm: true, now: true }), `세션 재시작 · ${v.title}`, `세션 재시작 실패 · ${v.title}`) });
}

/** 전체 재시작 · 전체 압축 (SPEC 8 · 8.1 · 14.4 · 2026-11-30): 「전체」 메뉴 — 떠 있는 세션 모두에 (묶음을 보고 있으면 그 묶음만)
 *  쉬는 세션은 바로 · 작업 중인 세션이 있으면 쉴 때(기본) · 지금을 고른다 (지금이면 경고 · 빨강)
 *  압축은 세션마다 문맥 크기를 보여 주고 (무엇이 줄어드는지) · 되돌릴 수 없어 늘 빨강 */
function confirmBulkRun(compact) {
  const list = compact ? compactTargets() : restartTargets();
  if (!list.length) {
    toast('대상 없음');
    return;
  }
  const g = scopeName();
  const head = g || '전체';
  const name = compact ? '압축' : '재시작';
  const busy = list.filter((v) => v.busy).length;
  const n = `작업 중 <span class="num">${busy}</span>개`;
  const one = (v) => `${esc(v.title)}${compact && v.actual && v.actual.ctx ? ` <span class="num">${tokens(v.actual.ctx)}</span>` : ''}`;
  const L = {
    kind: 'confirm',
    title: `${head} ${name}`,
    seg: busy
      ? {
          options: [
            ['idle', '쉴 때'],
            ['now', '지금'],
          ],
          value: 'idle',
        }
      : null,
    detail: (x) => `${list.map(one).join(' · ')}<br>${compact ? '문맥 → 요약 · 되돌릴 수 없음' : '띄운 프로그램도 종료'}${busy ? `<br>${x.seg.value === 'now' ? `<span class="st-bad">${n} · 지금 끊김</span>` : `${n} · 쉴 때`}` : ''}`,
    ok: name,
    get danger() {
      return compact || (!!busy && this.seg.value === 'now');
    },
    run: () => act(postJson(`api/slots/${compact ? 'compact' : 'restart'}`, { confirm: true, when: L.seg ? L.seg.value : 'now', ...(g ? { group: g } : {}) }), `${head} ${name} · ${list.length}`, (r) => `${head} ${name} 안 함 · ${(r.body && r.body.error) || '실패'}`),
  };
  openLayer(L);
}
export const confirmRestartAll = () => confirmBulkRun(false);
export const confirmCompactAll = () => confirmBulkRun(true);

export function confirmCompact(id) {
  const v = slotOf(id);
  if (!v) return;
  const ctx = v.actual && v.actual.ctx ? `문맥 <span class="num">${tokens(v.actual.ctx)}</span> → 요약` : '요약';
  const L = {
    kind: 'confirm',
    title: `${v.title} 압축`,
    detail: `${ctx} · 되돌릴 수 없음`,
    seg: v.busy
      ? {
          options: [
            ['idle', '쉴 때'],
            ['now', '지금'],
          ],
          value: 'idle',
        }
      : null,
    ok: '압축',
    danger: true,
    run: () => act(postJson(`api/slots/${encodeURIComponent(id)}/compact`, { confirm: true, when: L.seg ? L.seg.value : 'now' }), `압축 · ${v.title}`, `압축 실패 · ${v.title}`),
  };
  openLayer(L);
}

/* ───── 슬롯 설정 (SPEC 6.5 · 14.2) ───── */

/** 전체 설정 (SPEC 14.4 · 2026-11-26): 세션 하나의 설정 창과 같은 칸(모델 · effort · 자동 압축 · 적용) + 칸마다 「그대로」
 *  바뀌는 세션 · 다시 시작 · 먼저 압축 수를 고를 때마다 보여 준다 · 바뀌는 것이 없으면 저장 단추를 숨긴다
 *  모델 (SPEC 7.2 · 2026-11-30): 모든 세션이 대상이면 계기판의 모델 고르기와 같은 일 — 서버가 세션을 모두 「자동」으로 두고 모드를 그 모델로 바꾼다 (따로 정해 둔 세션도 함께) */
export function openAllDialog() {
  const L = { kind: 'all', form: { model: KEEP, effort: KEEP, ac: KEEP, idle: KEEP, uc: KEEP, apply: 'idle' } };
  L.summary = () => allSummary(L.form);
  L.off = () => !allChanged(L.form).length;
  openLayer(L);
}

/** effort 「자동」이 그 모델에서 무엇이 되는지 (서버 config effortDefaults · SPEC 6.2) */
const effortOf = (policy, fam) => (policy === 'auto' ? ((data.status.caps.effortDefaults || {})[fam] ?? null) : policy);
/** 전체 설정을 저장하면 그 슬롯이 무엇이 되는지 */
function afterOf(v, f) {
  const model = f.model === KEEP ? v.model : f.model;
  const fam = familyOf(model);
  const ac = { ...(f.ac === KEEP ? v.autocompact : acOf(f.ac)), idle: f.idle === KEEP ? idleKey(v.autocompact) : f.idle };
  return { fam, effort: effortOf(f.effort === KEEP ? v.effort : f.effort, fam), ac, uc: f.uc === KEEP ? !!v.ultracode : f.uc === 'on' };
}
/** 모델 칸으로 그 세션이 바뀌는가: 모든 세션이 대상이면 모드가 바뀌거나 · 따로 정해 둔 세션이 「자동」으로 돌아온다 */
const modelChanges = (v, f) => (scopeWhole() && f.model !== 'auto' ? v.model !== 'auto' || data.status.mode.mode !== f.model : v.model !== f.model);
const allChanged = (f) =>
  scopeSlots().filter((v) => (f.model !== KEEP && modelChanges(v, f)) || (f.effort !== KEEP && v.effort !== f.effort) || (f.ac !== KEEP && acKey(v.autocompact) !== f.ac) || (f.idle !== KEEP && (f.ac === KEEP ? v.autocompact.enabled !== false : f.ac !== 'off') && idleKey(v.autocompact) !== f.idle) || (f.uc !== KEEP && !!v.ultracode !== (f.uc === 'on')));
/** 다시 뜰 세션: 관리 탭으로 떠 있고 · 띄운 사양과 바뀐 뒤의 목표가 다르다 (서버 sameSpec 과 같은 비교) */
function relaunches(v, a) {
  const l = v.launched;
  if (!v.wrapper || !l) return false;
  const la = l.autocompact || {};
  const idleL = la.enabled ? la.idle || 'on' : null;
  return l.model !== a.fam || (l.effort || null) !== (a.effort || null) || !!la.enabled !== !!a.ac.enabled || (la.window || null) !== (a.ac.enabled ? a.ac.window || 'auto' : null) || idleL !== (a.ac.enabled ? a.ac.idle || 'on' : null) || !!l.ultracode !== a.uc;
}
function allSummary(f) {
  const ch = allChanged(f);
  if (!ch.length) return '바뀌는 세션 없음';
  const re = ch.filter((v) => relaunches(v, afterOf(v, f)));
  const pre = re.filter((v) => preCompactFor(v, afterOf(v, f).fam)).length;
  const busy = f.apply === 'now' ? re.filter((v) => v.busy).length : 0;
  const when = f.apply === 'now' ? '지금' : '쉴 때부터';
  return `${ch.map((v) => esc(v.title)).join(' · ')}<br>${re.length ? `세션 <span class="num">${re.length}</span>개 다시 시작 · ${when}` : '다시 시작 없음'}${preText(pre)}${busy ? `<br><span class="st-bad">작업 중 <span class="num">${busy}</span>개 · 지금 끊김</span>` : ''}`;
}

/** 전체 설정 저장 — 고른 칸만 보낸다 · 지금 + 다시 뜰 세션 중에 작업 중이 있으면 확인 창 (세션 하나와 같다) */
export function saveAll(L) {
  const f = L.form;
  const ch = allChanged(f);
  if (!ch.length) return;
  const g = scopeName(); // 묶음을 보고 있으면 그 묶음만 (SPEC 12.7)
  const head = g || '전체';
  const body = { apply: f.apply, confirm: true, ...(g ? { group: g } : {}) };
  if (f.model !== KEEP) body.model = f.model;
  if (f.effort !== KEEP) body.effort = f.effort;
  if (f.ac !== KEEP) body.autocompact = acOf(f.ac, f.idle !== KEEP && f.ac !== 'off' ? f.idle : undefined);
  else if (f.idle !== KEEP) body.idle = f.idle; // 쉴 때 압축만 (자동 압축 · 기준은 세션마다 그대로)
  if (f.uc !== KEEP) body.ultracode = f.uc === 'on';
  // Fable 로 가는데 아직 막혀 있으면 서버가 아무것도 바꾸지 않는다 (probe · 「그래도 복귀」는 계기판의 모델 고르기에서)
  const send = () => act(postJson('api/slots/settings', body), `${head} 설정 · 세션 ${ch.length}개`, (r) => `${head} 설정 안 함 · ${r.body && r.body.probe ? 'Fable 아직 막힘' : (r.body && r.body.error) || '실패'}`);
  const busy = f.apply === 'now' ? ch.filter((v) => v.busy && relaunches(v, afterOf(v, f))).length : 0;
  if (busy) {
    openLayer({ kind: 'confirm', title: `${head} 지금 적용`, detail: `<span class="st-bad">작업 중 <span class="num">${busy}</span>개 · 지금 끊김</span>`, ok: '적용', danger: true, run: send });
    return;
  }
  send();
}

/** 세션 하나의 설정 창 · PC 에서 바로 고르기가 같이 쓰는 지금 값 */
const slotForm = (v) => ({ model: v.model, effort: v.effort, ac: acKey(v.autocompact), idle: idleKey(v.autocompact), uc: v.ultracode ? 'on' : 'off', apply: 'idle' });

export function openSlotDialog(id) {
  const v = slotOf(id);
  if (v) openLayer({ kind: 'slot', id, form: slotForm(v) });
}

/** 저장 (지금 + 작업 중이면 확인 창 · SPEC 14.4) */
export function saveSlot(id, form) {
  const v = slotOf(id);
  if (!v) return;
  const body = { model: form.model, effort: form.effort, autocompact: acOf(form.ac, form.ac === 'off' ? undefined : form.idle), ultracode: form.uc === 'on', apply: form.apply };
  const send = (confirm) => act(postJson(`api/slots/${encodeURIComponent(id)}/settings`, confirm ? { ...body, confirm: true } : body), `설정 · ${v.title}`, `설정 실패 · ${v.title}`);
  if (form.apply === 'now' && v.busy) {
    openLayer({ kind: 'confirm', title: `${v.title} 지금 적용`, detail: '<span class="st-bad">작업 중 · 지금 끊김</span>', ok: '적용', danger: true, run: () => send(true) });
    return;
  }
  send(false);
}

/** PC 상세의 고르기 칸을 바꿈 → 작은 팝업으로 쉴 때 / 지금 */
export function onTableSelect(sel) {
  sel.blur();
  pickSetting(sel.dataset.id, sel.dataset.field, sel.value);
}

/** PC 에서 바로 고르기 (표의 모델 · 문맥 칸 메뉴 · 상세의 고르기 칸): 값 하나를 바꾼다 → 작은 팝업으로 쉴 때 / 지금 · 지금 값과 같으면 아무 일도 없다
 *  쉴 때 압축은 자동 압축이 켜졌을 때만 (SPEC 6.6 · uiux#5) */
export function pickSetting(id, field, value) {
  const v = slotOf(id);
  if (!v) return;
  const form = slotForm(v);
  let what = '';
  if (field === 'model') {
    if (!(value in POLICY) || value === form.model) return;
    form.model = value;
    what = `모델 ${policyName(value)}`;
  } else if (field === 'effort') {
    if (value === form.effort) return;
    form.effort = value;
    what = `effort ${value === 'auto' ? '자동' : value}`;
  } else if (field === 'ac') {
    if ((value !== 'off' && !(value in WIN)) || value === form.ac) return;
    form.ac = value;
    what = `자동 압축 ${value === 'off' ? '꺼짐' : WIN[value]}`;
  } else if (field === 'idle') {
    if (!Object.hasOwn(IDLE_NAME, value) || form.ac === 'off' || value === form.idle) return;
    form.idle = value;
    what = `쉴 때 압축 ${IDLE_NAME[value]}`;
  } else if (field === 'uc') {
    if ((value !== 'on' && value !== 'off') || value === form.uc) return;
    form.uc = value;
    what = `Ultracode ${value === 'on' ? '켬' : '끔'}`;
  } else return;
  const L = {
    kind: 'pop',
    id: v.id,
    title: `${v.title} · ${what}`,
    apply: 'idle',
    form,
    run: () => {
      ui.layer = null;
      renderLayer();
      saveSlot(v.id, { ...form, apply: L.apply });
    },
  };
  openLayer(L);
}

/* ───── 데몬 작업 (설정 화면 — Claude Code 업데이트 · 전체 메뉴의 탭 — 기존 탭 교체 · 탭 다시 만들기 · SPEC 11 · 14.3) ───── */

export function checkUpdates() {
  act(postJson('api/updates', { action: 'check' }), '업데이트 확인', '확인 실패');
}

export function confirmUpdate() {
  const u = data.status.updates;
  openLayer({
    kind: 'confirm',
    title: 'Claude Code 업데이트',
    detail: `<span class="num">${esc(u.installed)}</span> → <span class="num">${esc(u.latest)}</span> · 새로 띄우는 세션부터`,
    ok: '업데이트',
    run: () => act(postJson('api/updates', { action: 'install', confirm: true }), '업데이트 시작', '업데이트 실패'),
  });
}

export function confirmRestartOutdated() {
  const u = data.status.updates;
  openLayer({
    kind: 'confirm',
    title: `세션 ${u.outdated}개 재시작`,
    // 이어서 진행 메시지는 설정(이어서 진행 · SPEC 9)을 따른다 — 쉴 때 다시 띄우므로 「모두」일 때만 간다 (끊긴 세션 = 한도로 멈춘 것뿐)
    detail: `Claude Code <span class="num">${esc(u.installed)}</span> · 쉴 때부터${data.status.settings.resumeOnRestart === 'all' ? ' · 이어서 진행' : ''}`,
    ok: '재시작',
    run: () => act(postJson('api/updates', { action: 'restart', confirm: true }), `재시작 예약 · 세션 ${u.outdated}개`, '재시작 실패'),
  });
}

export function confirmCutover() {
  const s = data.status;
  const n = s.slots.filter((v) => v.legacy || (!v.tab && !v.parked)).length; // 꺼 둔 세션은 띄우지 않는다 (cutover.js toLaunch)
  openLayer({ kind: 'confirm', title: `기존 탭 ${s.legacy}개 교체`, detail: `모두 쉬면 시작 · 세션 ${n}개 다시 띄움`, ok: '교체', run: () => act(postJson('api/cutover', { confirm: true }), `교체 예약 · 기존 탭 ${s.legacy}개`, '교체 예약 실패') });
}

export function cancelCutover() {
  act(postJson('api/cutover', { cancel: true }), '교체 취소', '실패');
}

/** 탭 다시 만들기 (SPEC 11.1): 모두 쉴 때 탭을 닫고 같은 대화로 다시 띄운다 — 새 환경(PATH) · 고친 래퍼가 쓰이게 */
export function confirmRecreate() {
  const n = data.status.slots.filter((v) => v.tab && !v.parked).length; // 꺼 둔 세션은 닫고 다시 띄우지 않는다 (recreate.js toLaunch)
  openLayer({
    kind: 'confirm',
    title: `탭 ${n}개 다시 만들기`,
    detail: '모두 쉬면 시작 · 띄운 프로그램도 종료',
    ok: '다시 만들기',
    run: () => act(postJson('api/recreate', { confirm: true }), `다시 만들기 예약 · 탭 ${n}개`, (r) => `다시 만들기 안 함 · ${(r.body && r.body.error) || '실패'}`),
  });
}

export function cancelRecreate() {
  act(postJson('api/recreate', { cancel: true }), '다시 만들기 취소', '실패');
}

