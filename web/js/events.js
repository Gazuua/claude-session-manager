/* 누름 · 키 · 주소 (SPEC 14.4): 문서 하나에 듣는 함수를 달고 data-* 로 나눈다
 * data-tab = 탭 · data-kind = 로그 종류 · data-theme = 테마 · data-rsr = 이어서 진행 · data-act = 동작 (창 안이면 창의 동작)
 * 메뉴(폰 아래 시트 · PC 펼침)의 줄은 본문의 같은 이름 동작으로 간다 — 세션 하나 · 전체 메뉴가 같은 이름을 쓴다 (screens/sessions.js)
 * 본문의 동작은 표 하나(ACTS · data-act → 함수) — 새 동작은 동작 모듈의 함수 + 표에 한 줄 (arch#7 2026-12-02 · 전에는 59갈래 switch) */
import { ui, data, viewSlots, slotOf, setResEvery, setPollEvery, webStale, isPhone, can, appBridge } from './state.js';
import { poll, pollFresh, loadFolders } from './api.js';
import { setTab, route, openSetPage, closeSetPage, chartHover } from './nav.js';
import { render, updateTop, openLayer, closeLayer, renderLayer, frameKind, resetFrame } from './frame.js';
import { setLogKind, moreEvents, setTheme, setAutoSwitch, setResumeOnBoot, setResumeOnRestart, setFallbackModel, sendCmd, confirmBulkCmd, openRc, confirmShellKill, confirmMode, confirmRestart, confirmRestartAll, confirmCompactAll, confirmCompact, openAllDialog, saveAll, openSlotDialog, saveSlot, onTableSelect, pickSetting, checkUpdates, confirmUpdate, confirmRestartOutdated } from './actions.js';
import { togglePower, confirmOnNew, confirmOff, confirmPowerAll, confirmRemove, openAddDialog, openNewFolderDialog, saveAdd, setPicking, holdPick, togglePick, startOrdering, finishOrdering, dropOrder, keyMoveOrder, setGroupFilter, openGroupDialog, toggleMember, saveGroup, ungroup, confirmCutover, cancelCutover, confirmRecreate, cancelRecreate } from './actions-slots.js';
import { dragTarget, startDrag } from './reorder.js';
import { togglePush, setPushGroup, setPushQuiet, testPush, removePushDevice, appAsk, appUpdate } from './push.js';

/** PC 세션 화면: 고른 세션 (null = 풀기) — 그 세션의 로그를 같이 읽는다 */
function selectSlot(id) {
  ui.sel = id;
  if (!id) data.slotLog = null;
  render(true);
  poll();
}

/** ↑ · ↓ 로 고른 세션을 옮긴다 (PC 세션 화면 · 보이는 세션 안에서 · 끝에서 멈춘다) */
function moveSel(d) {
  const ids = viewSlots().map((v) => v.id);
  if (!ids.length) return;
  const i = ids.indexOf(ui.sel);
  selectSlot(ids[i < 0 ? (d > 0 ? 0 : ids.length - 1) : Math.max(0, Math.min(ids.length - 1, i + d))]);
}

/** 편집 창(세션 하나 · 전체 · 폴더 추가 · 묶음)의 저장 */
function saveLayer(L) {
  if (L.kind === 'slot') saveSlot(L.id, L.form, L);
  else if (L.kind === 'all') saveAll(L);
  else if (L.kind === 'add') saveAdd(L);
  else if (L.kind === 'group') saveGroup(L);
}

/** 창 닫기 (취소 · 바깥 · Esc · 앱의 뒤로) — 편집 창 · 팝업에서 연 확인 창(cancelTo)이면 그 창으로 돌아간다 (고른 값 그대로 · webcode#14 2026-12-02) */
const dismiss = (L) => (L.cancelTo ? openLayer(L.cancelTo) : closeLayer()); // 시트로 돌아가기(back)는 closeLayer 가 (frame.js)

/** 창(시트 · 확인 · 설정 · 셸 · 추가 · 팝업) 안의 누름 */
function onLayerClick(L, el, a, id) {
  if (L.busy) return;
  if (a === 'close') dismiss(L);
  else if (a === 'ok' && L.run) L.run();
  else if (a === 'seg') {
    if (L.kind === 'pop') L.apply = el.dataset.v;
    else if (L.seg) L.seg.value = el.dataset.v;
    renderLayer();
  } else if (a === 'pick') {
    // 고르기 칸 · 스위치 (data-v = 고른 값 · 스위치는 누르면 될 값 on · off)
    const v = el.dataset.v;
    const n = el.dataset.name;
    if (n === 'member') toggleMember(L, v);
    else if (n === 'launchNow' || n === 'newConv') L.form[n] = v === 'on';
    else if (n) L.form[n] = v;
    renderLayer();
  } else if (a === 'save') saveLayer(L);
  else if (L.kind === 'shells' && a === 'shell-kill') {
    confirmShellKill(L.id, Number(el.dataset.pid), el.dataset.start);
  } else if (L.kind === 'sheet' || L.kind === 'dash') {
    // 아래 시트(세션 상세 · 전체 · 모델 상세)의 줄 · 스위치 · 단추: 시트를 닫고 본문의 같은 동작
    ui.layer = null;
    renderLayer();
    onPageClick(el, a, id);
  }
}

/** 본문의 동작: data-act → (누른 요소, data-id) — 새 동작은 여기 한 줄 (⋯ 여닫기 menu 는 onPageClick · 창 안의 누름은 onLayerClick)
 *  화면에 놓인 동작마다 여기 있는지는 test/web-ui.test.js 가 본다 */
export const ACTS = {
  sheet: (el, id) => openLayer({ kind: 'sheet', id }),
  dash: () => openLayer({ kind: 'dash' }),
  // 설정: 항목을 연다 · 첫 화면으로 · 자원 화면을 새로 읽는 주기 (설정 › 화면 · 이 기기)
  'set-page': (el) => openSetPage(el.dataset.v),
  'set-back': () => closeSetPage(),
  'res-every': (el) => {
    setResEvery(Number(el.dataset.v));
    render(true);
  },
  // 상태를 새로 읽는 주기 (설정 › 화면 › 화면 갱신 · 이 기기)
  'poll-every': (el) => {
    setPollEvery(Number(el.dataset.v));
    render(true);
  },
  // 자원 화면: 프로세스를 무엇으로 줄 세울지
  'res-sort': (el) => {
    ui.resSort = el.dataset.v === 'cpu' ? 'cpu' : 'mem';
    render(true);
  },
  // PC: 세션을 고른다 (오른쪽 열의 상세 · 같은 줄을 다시 누르면 풀림 — 이상 줄에서 오면 늘 고름) · 표에서 바로 고르기
  pick: (el, id) => selectSlot(el.dataset.on || ui.sel !== id ? id : null),
  unpick: () => selectSlot(null),
  // 여러 개 고르기 (SPEC 12.8): 머리의 「선택」 · 「취소」 · 줄을 눌러 고르고 푼다
  'pick-mode': () => setPicking(!ui.picking),
  'pick-toggle': (el, id) => togglePick(id),
  set: (el, id) => {
    pickSetting(id, el.dataset.field, el.dataset.v);
    render(true);
  },
  // 세션 하나
  edit: (el, id) => openSlotDialog(id),
  power: (el, id) => togglePower(id),
  restart: (el, id) => confirmRestart(id),
  compact: (el, id) => confirmCompact(id),
  'on-new': (el, id) => confirmOnNew(id),
  off: (el, id) => confirmOff(id),
  remove: (el, id) => confirmRemove(id),
  shells: (el, id) => openLayer({ kind: 'shells', id }),
  rc: (el, id) => openRc(id),
  'cmd-resume': (el, id) => sendCmd(id, 'resume'),
  'cmd-finish': (el, id) => sendCmd(id, 'finish'),
  'cmd-stop': (el, id) => sendCmd(id, 'stop'),
  // 전체 (세션 카드 머리 「전체」)
  'all-edit': () => openAllDialog(),
  'all-restart': () => confirmRestartAll(),
  'all-compact': () => confirmCompactAll(),
  'all-on': () => confirmPowerAll('on'),
  'all-off': () => confirmPowerAll('off'),
  'all-cmd-resume': () => confirmBulkCmd('resume'),
  'all-cmd-finish': () => confirmBulkCmd('finish'),
  'all-cmd-stop': () => confirmBulkCmd('stop'),
  // 묶음 (SPEC 12.7): 걸러 보기 · 새 묶음 · 고치기 · 풀기 · 탭 (기존 탭 교체 · 다시 만들기)
  'group-pick': (el) => setGroupFilter(el.dataset.v),
  'group-new': () => openGroupDialog(false),
  'group-edit': () => openGroupDialog(true),
  'group-del': () => ungroup(),
  cutover: () => confirmCutover(),
  'cutover-cancel': () => cancelCutover(),
  recreate: () => confirmRecreate(),
  'recreate-cancel': () => cancelRecreate(),
  // 모델 카드 · 설정
  mode: (el) => confirmMode(el.dataset.target),
  'auto-switch': () => setAutoSwitch(!data.status.mode.autoSwitch),
  fallback: (el) => setFallbackModel(el.dataset.v),
  boot: () => setResumeOnBoot(!data.status.settings.resumePromptOnBoot),
  'upd-check': () => checkUpdates(),
  'upd-install': () => confirmUpdate(),
  'upd-restart': () => confirmRestartOutdated(),
  // 폰 알림 (설정 · SPEC 14.8) · 안드로이드 앱의 권한 줄 (SPEC 14.14)
  'push-device': () => togglePush(),
  'push-group': (el) => setPushGroup(el.dataset.v),
  'push-test': () => testPush(),
  'push-quiet': () => setPushQuiet({ enabled: !data.status.push.quiet.enabled }),
  'push-keep': (el) => setPushQuiet({ keep: el.dataset.v }),
  'push-remove': (el, id) => removePushDevice(id),
  'app-ask': (el) => appAsk(el.dataset.v),
  'app-update': () => appUpdate(),
  // 폴더
  add: (el) => openAddDialog(el.dataset.dir, el.dataset.conv === '1'),
  'new-folder': () => openNewFolderDialog(),
  order: () => startOrdering(),
  'order-done': () => finishOrdering(),
  // 폴더 화면: 그 폴더로 들어가거나 위로 (서버가 준 경로만)
  'folder-go': (el) => {
    ui.folderDir = el.dataset.dir || '';
    loadFolders()
      .then(() => render(true))
      .catch(() => {});
  },
  more: () => moreEvents(),
};

/** 본문(창 바깥)의 누름 — 메뉴 · 시트의 줄도 여기로 온다 · ⋯ 말고 무엇을 누르든 열린 ⋯ 메뉴는 닫는다 */
function onPageClick(el, a, id) {
  if (a === 'menu') {
    ui.menu = ui.menu === id ? null : id;
    render(true);
    return;
  }
  ui.menu = null;
  if (Object.hasOwn(ACTS, a)) ACTS[a](el, id);
}

function onClick(e) {
  // 길게 눌러 고르기에 들어간 뒤 손을 뗄 때의 누름 (아래 hold*) — 방금 고른 줄이 도로 풀리지 않게 삼킨다
  if (ui.held) {
    ui.held = false;
    e.preventDefault();
    return;
  }
  const L = ui.layer;
  // 바깥(어두운 바탕)을 누르면 닫는다 (편집 창은 바뀐 게 없을 때만이지만, 이 화면의 창은 저장 전까지 아무것도 바꾸지 않는다)
  if (L && e.target.dataset && e.target.dataset.bg && !L.busy) {
    dismiss(L);
    return;
  }
  const el = e.target.closest('[data-tab],[data-kind],[data-act],[data-theme],[data-rsr]');
  if (ui.menu && !(el && el.dataset.act === 'menu')) {
    const keep = el && el.closest('.mmenu');
    ui.menu = null;
    if (!keep) render(true);
  }
  if (!el) return;
  if (el.dataset.tab) {
    e.preventDefault();
    setTab(el.dataset.tab);
    return;
  }
  if (el.dataset.kind) {
    setLogKind(el.dataset.kind);
    return;
  }
  if (el.dataset.theme) {
    setTheme(el.dataset.theme);
    return;
  }
  if (el.dataset.rsr) {
    setResumeOnRestart(el.dataset.rsr);
    return;
  }
  const a = el.dataset.act;
  const id = el.dataset.id;
  if (L && el.closest('#layer')) {
    onLayerClick(L, el, a, id);
    return;
  }
  onPageClick(el, a, id);
}

/** 고르기 칸 · 입력 칸 (켜고 끄는 것은 스위치 — 누름으로 온다) */
function onChange(e) {
  const el = e.target;
  const L = ui.layer;
  if (L && L.kind === 'add' && el.closest('#layer') && el.dataset.name === 'position') {
    L.form.position = Number(el.value);
    return;
  }
  if (el.dataset.field && el.closest('#scr')) onTableSelect(el);
  // 조용한 시간의 시각 (설정 · 알림)
  if (el.dataset.quiet && el.closest('#scr')) setPushQuiet({ [el.dataset.quiet]: Number(el.value) });
}

function onInput(e) {
  const L = ui.layer;
  if (L && L.kind === 'add' && (e.target.dataset.name === 'title' || e.target.dataset.name === 'dir')) L.form[e.target.dataset.name] = e.target.value.trim();
  if (L && L.kind === 'group' && e.target.dataset.name === 'gname') L.form.name = e.target.value;
}

/* ───── 폰: 세션 줄을 길게 누르면 고르기 (SPEC 12.8 · 사용자 요청 2026-12-05 「폰은 선택 버튼 대신 길게 누르고 있으면 선택으로」) ─────
 * 누른 채 HOLD_MS 가 지나거나 브라우저가 길게 누름을 먼저 알리면(contextmenu — 기기의 길게 누르기 시간) 그 줄을 고른 채 고르기로 들어간다
 * 그 전에 움직이거나(밀기 · 당겨서 새로 읽기) 떼면 보통 누름이다 · 들어간 뒤 손을 뗄 때 오는 누름은 삼킨다 (onClick) */
const HOLD_MS = 450;
const HOLD_SLOP = 8; // 이만큼 움직이면 누르고 있는 것이 아니다 (px · 안드로이드의 터치 기준과 같다)
let hold = null; // 누르고 있는 줄 { id, x, y, timer }

function holdEnd() {
  if (hold) clearTimeout(hold.timer);
  hold = null;
}
/** 길게 누를 수 있는 줄인가 → 그 세션 id (폰의 세션 줄 · 고르는 중 · 순서 편집 · 창 · 메뉴가 아닐 때 · 세션이 둘 이상 — PC 의 「선택」 단추와 같은 조건) */
function holdTarget(e) {
  if (!isPhone() || ui.tab !== 'sessions' || ui.picking || ui.ordering || ui.layer || ui.menu) return null;
  if (e.isPrimary === false || (e.pointerType === 'mouse' && e.button !== 0)) return null;
  if (!can() || data.status.slots.length < 2) return null;
  const row = e.target && e.target.closest ? e.target.closest('.srow[data-act="sheet"]') : null;
  return row ? row.dataset.id : null;
}
/** 길게 눌렀다: 그 줄을 고른 채 고르기로 · 손끝 알림 (앱 v1.2.5 ~ csmApp.haptic — 기기의 터치 진동 설정을 따른다) */
function holdFire() {
  const h = hold;
  holdEnd();
  if (!h || ui.pulling || ui.layer || ui.menu || ui.ordering || !holdPick(h.id)) return; // 당기는 중이면 당기기다 (pull.js)
  ui.held = true;
  const app = appBridge();
  if (app && typeof app.haptic === 'function') app.haptic();
}

/** PC 의 세션 화면인가 (순서 편집 중이 아닐 때) */
const pcSessions = () => frameKind() === 'pc' && ui.tab === 'sessions' && !ui.ordering && !ui.picking;

function onKey(e) {
  const L = ui.layer;
  // 순서 편집: 손잡이에서 ↑ · ↓ = 한 칸 · Esc = 완료
  if (ui.ordering && !L && e.target.dataset && e.target.dataset.grip && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
    e.preventDefault();
    keyMoveOrder(e.target.dataset.grip, e.key === 'ArrowUp' ? -1 : 1);
    return;
  }
  if (e.key === 'Escape' && ui.ordering && !L) {
    finishOrdering();
    return;
  }
  // 여러 개 고르는 중: Esc = 취소 (열린 창 · 메뉴가 먼저 닫힌다)
  if (e.key === 'Escape' && ui.picking && !L && !ui.menu) {
    setPicking(false);
    return;
  }
  // 단추가 아닌 요소의 role=button (위 띠의 종합 등 · frame.js): Enter · Space 로 누른다 (2차 리뷰 — 마우스로만 눌렸다)
  const t = e.target;
  if ((e.key === 'Enter' || e.key === ' ') && t && t.tagName !== 'BUTTON' && t.getAttribute && t.getAttribute('role') === 'button') {
    e.preventDefault();
    t.click();
    return;
  }
  if (e.key === 'Escape') {
    if (L && !L.busy) {
      e.preventDefault();
      dismiss(L);
    } else if (ui.menu) {
      ui.menu = null;
      render(true);
    } else if (ui.sel && pcSessions()) selectSlot(null);
    return;
  }
  // PC 세션 화면 (창 · 메뉴가 없고 입력 칸 · 단추에 있지 않을 때): ↑ · ↓ = 세션 고르기 · Enter = 고른 세션 열기 (Remote Control)
  if (!L && !ui.menu && pcSessions() && !e.ctrlKey && !e.metaKey && !e.altKey && !/^(INPUT|SELECT|TEXTAREA|BUTTON|A)$/.test(e.target.tagName)) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      moveSel(e.key === 'ArrowDown' ? 1 : -1);
      return;
    }
    const v = e.key === 'Enter' && ui.sel ? slotOf(ui.sel) : null;
    if (v && v.rc) {
      e.preventDefault();
      openRc(v.id);
      return;
    }
  }
  if (e.key === 'Enter' && L && !L.busy && !e.isComposing) {
    if (t.tagName === 'BUTTON' || t.tagName === 'TEXTAREA') return; // 단추(스위치도)는 제 일을 한다
    if (L.kind === 'slot' || L.kind === 'add' || L.kind === 'group' || (L.kind === 'all' && !(L.off && L.off(L)))) {
      e.preventDefault();
      saveLayer(L);
    }
  }
  // 창 안에서만 Tab 이 돈다
  if (e.key === 'Tab' && L) {
    const box = document.querySelector('#layer .modal, #layer .edm, #layer .pop, #layer .sheet');
    if (!box) return;
    const f = [...box.querySelectorAll('button:not([disabled]):not([tabindex="-1"]), input, select')].filter((x) => x.offsetParent !== null);
    if (!f.length) return;
    const i = f.indexOf(document.activeElement);
    if (e.shiftKey && (i <= 0 || i === -1)) {
      e.preventDefault();
      f[f.length - 1].focus();
    } else if (!e.shiftKey && i === f.length - 1) {
      e.preventDefault();
      f[0].focus();
    }
  }
}

export function bindEvents() {
  document.addEventListener('click', onClick);
  document.addEventListener('change', onChange);
  document.addEventListener('input', onInput);
  document.addEventListener('keydown', onKey);
  // 순서 끌기 (PC = 줄 어디든 · 폰 = 손잡이만 · reorder.js)
  document.addEventListener('pointerdown', (e) => {
    const row = dragTarget(e);
    if (row) startDrag(e, row, dropOrder);
  });
  document.addEventListener('pointermove', chartHover);
  document.addEventListener('pointerdown', chartHover);
  // 누르고 있는 동안에는 본문을 다시 그리지 않는다 (frame.js frozen) — 자주 새로 그리는 화면에서 누른 것이 사라져 누름이 먹히지 않는 일을 막는다
  document.addEventListener('pointerdown', () => {
    ui.pressAt = Date.now();
  });
  const released = () => {
    if (!ui.pressAt) return;
    ui.pressAt = 0;
    setTimeout(render, 60); // 미뤄 둔 것을 그린다 (누름 처리 뒤에)
  };
  document.addEventListener('pointerup', released);
  document.addEventListener('pointercancel', released);
  // 폰: 세션 줄을 길게 누르면 고르기 (위 hold*)
  document.addEventListener('pointerdown', (e) => {
    holdEnd();
    ui.held = false;
    const id = holdTarget(e);
    if (id) hold = { id, x: e.clientX, y: e.clientY, timer: setTimeout(holdFire, HOLD_MS) };
  });
  document.addEventListener('pointermove', (e) => {
    if (hold && Math.hypot(e.clientX - hold.x, e.clientY - hold.y) > HOLD_SLOP) holdEnd();
  });
  const holdUp = () => {
    holdEnd();
    if (ui.held) setTimeout(() => (ui.held = false), 300); // 손을 뗀 바로 뒤의 누름만 삼킨다
  };
  document.addEventListener('pointerup', holdUp);
  document.addEventListener('pointercancel', holdUp);
  // 브라우저가 길게 누름을 먼저 알릴 때 (안드로이드): 그때 들어간다 · 그 손가락의 누름 메뉴는 띄우지 않는다 (Windows 의 터치는 손을 뗄 때 온다)
  document.addEventListener('contextmenu', (e) => {
    if (!hold && !ui.held) return;
    e.preventDefault();
    if (hold) holdFire();
  });
  window.addEventListener('hashchange', route);
  // 안드로이드 앱의 뒤로 단추 (SPEC 14.14): 열린 창 · 메뉴 · 순서 편집을 먼저 닫는다 → 닫았으면 true (아니면 앱이 앞 화면으로 · 끝)
  window.csmBack = () => {
    const L = ui.layer;
    if (L) {
      if (!L.busy) dismiss(L);
      return true;
    }
    if (ui.menu) {
      ui.menu = null;
      render(true);
      return true;
    }
    if (ui.ordering) {
      finishOrdering();
      return true;
    }
    if (ui.picking) {
      setPicking(false);
      return true;
    }
    return false;
  };
  window.matchMedia('(max-width: 700px)').addEventListener('change', () => {
    resetFrame();
    render(true);
    poll();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    pollFresh();
    updateTop();
  });
  // 앱이 다시 열릴 때 묻는다 (SPEC 14.14 · FINDINGS 10.61): 이 화면을 그대로 써도 되나 — 그린 적이 있고 화면 파일이 그대로면 true (지금 한 번 읽는다) · 아니면 앱이 새로 받는다
  window.csmResume = () => {
    if (!data.status || webStale()) return false;
    pollFresh();
    updateTop();
    return true;
  };
}
