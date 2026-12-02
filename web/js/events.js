/* 누름 · 키 · 주소 (SPEC 14.4): 문서 하나에 듣는 함수를 달고 data-* 로 나눈다
 * data-tab = 탭 · data-kind = 로그 종류 · data-theme = 테마 · data-rsr = 이어서 진행 · data-act = 동작 (창 안이면 창의 동작)
 * 메뉴(폰 아래 시트 · PC 펼침)의 줄은 본문의 같은 이름 동작으로 간다 — 세션 하나 · 전체 메뉴가 같은 이름을 쓴다 (screens/sessions.js) */
import { ui, data, scopeSlots, slotOf, setResEvery, webStale } from './state.js';
import { poll, pollFresh, loadFolders } from './api.js';
import { setTab, route, openSetPage, closeSetPage, chartHover } from './nav.js';
import { render, updateTop, openLayer, closeLayer, renderLayer, frameKind, resetFrame } from './frame.js';
import {
  setLogKind,
  moreEvents,
  setTheme,
  setAutoSwitch,
  setResumeOnBoot,
  setResumeOnRestart,
  setFallbackModel,
  sendCmd,
  confirmBulkCmd,
  openRc,
  confirmShellKill,
  confirmMode,
  confirmRestart,
  confirmRestartAll,
  confirmCompactAll,
  confirmCompact,
  openAllDialog,
  saveAll,
  openSlotDialog,
  saveSlot,
  onTableSelect,
  pickSetting,
  checkUpdates,
  confirmUpdate,
  confirmRestartOutdated,
} from './actions.js';
import { togglePower, confirmOnNew, confirmOff, confirmPowerAll, confirmRemove, openAddDialog, openNewFolderDialog, saveAdd, startOrdering, finishOrdering, dropOrder, keyMoveOrder, setGroupFilter, openGroupDialog, toggleMember, saveGroup, ungroup, confirmCutover, cancelCutover, confirmRecreate, cancelRecreate } from './actions-slots.js';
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
  const ids = scopeSlots().map((v) => v.id);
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

/** 본문(창 바깥)의 누름 — 메뉴 · 시트의 줄도 여기로 온다 */
function onPageClick(el, a, id) {
  if (a !== 'menu') ui.menu = null;
  switch (a) {
    case 'menu':
      ui.menu = ui.menu === id ? null : id;
      render(true);
      break;
    case 'sheet':
      openLayer({ kind: 'sheet', id });
      break;
    // 설정: 항목을 연다 · 첫 화면으로
    case 'set-page':
      openSetPage(el.dataset.v);
      break;
    case 'set-back':
      closeSetPage();
      break;
    case 'res-every': // 설정 › 화면: 자원 화면을 새로 읽는 주기 (이 기기)
      setResEvery(Number(el.dataset.v));
      render(true);
      break;
    case 'res-sort': // 자원 화면: 프로세스를 무엇으로 줄 세울지
      ui.resSort = el.dataset.v === 'cpu' ? 'cpu' : 'mem';
      render(true);
      break;
    case 'dash':
      openLayer({ kind: 'dash' });
      break;
    // PC: 세션을 고른다 (오른쪽 열의 상세 · 같은 줄을 다시 누르면 풀림 — 이상 줄에서 오면 늘 고름) · 표에서 바로 고르기
    case 'pick':
      selectSlot(el.dataset.on || ui.sel !== id ? id : null);
      break;
    case 'unpick':
      selectSlot(null);
      break;
    case 'set':
      pickSetting(id, el.dataset.field, el.dataset.v);
      render(true);
      break;
    // 세션 하나
    case 'edit':
      openSlotDialog(id);
      break;
    case 'power':
      togglePower(id);
      break;
    case 'restart':
      confirmRestart(id);
      break;
    case 'compact':
      confirmCompact(id);
      break;
    case 'on-new':
      confirmOnNew(id);
      break;
    case 'off':
      confirmOff(id);
      break;
    case 'remove':
      confirmRemove(id);
      break;
    case 'shells':
      openLayer({ kind: 'shells', id });
      break;
    case 'rc':
      openRc(id);
      break;
    case 'cmd-resume':
    case 'cmd-finish':
    case 'cmd-stop':
      sendCmd(id, a.slice(4));
      break;
    // 전체 (세션 카드 머리 「전체」)
    case 'all-edit':
      openAllDialog();
      break;
    case 'all-restart':
      confirmRestartAll();
      break;
    case 'all-compact':
      confirmCompactAll();
      break;
    case 'all-on':
      confirmPowerAll('on');
      break;
    case 'all-off':
      confirmPowerAll('off');
      break;
    case 'all-cmd-resume':
    case 'all-cmd-finish':
    case 'all-cmd-stop':
      confirmBulkCmd(a.slice(8));
      break;
    // 묶음 (SPEC 12.7): 걸러 보기 · 새 묶음 · 고치기 · 풀기
    case 'group-pick':
      setGroupFilter(el.dataset.v);
      break;
    case 'group-new':
      openGroupDialog(false);
      break;
    case 'group-edit':
      openGroupDialog(true);
      break;
    case 'group-del':
      ungroup();
      break;
    case 'cutover':
      confirmCutover();
      break;
    case 'cutover-cancel':
      cancelCutover();
      break;
    case 'recreate':
      confirmRecreate();
      break;
    case 'recreate-cancel':
      cancelRecreate();
      break;
    // 모델 카드 · 설정
    case 'mode':
      confirmMode(el.dataset.target);
      break;
    case 'auto-switch':
      setAutoSwitch(!data.status.mode.autoSwitch);
      break;
    case 'fallback':
      setFallbackModel(el.dataset.v);
      break;
    case 'boot':
      setResumeOnBoot(!data.status.settings.resumePromptOnBoot);
      break;
    case 'upd-check':
      checkUpdates();
      break;
    case 'upd-install':
      confirmUpdate();
      break;
    case 'upd-restart':
      confirmRestartOutdated();
      break;
    // 폰 알림 (설정 · SPEC 14.8)
    case 'push-device':
      togglePush();
      break;
    case 'push-group':
      setPushGroup(el.dataset.v);
      break;
    case 'push-test':
      testPush();
      break;
    case 'push-quiet':
      setPushQuiet({ enabled: !data.status.push.quiet.enabled });
      break;
    case 'push-keep':
      setPushQuiet({ keep: el.dataset.v });
      break;
    case 'push-remove':
      removePushDevice(id);
      break;
    // 안드로이드 앱의 권한 줄 (SPEC 14.14)
    case 'app-ask':
      appAsk(el.dataset.v);
      break;
    case 'app-update':
      appUpdate();
      break;
    // 폴더
    case 'add':
      openAddDialog(el.dataset.dir, el.dataset.conv === '1');
      break;
    case 'new-folder':
      openNewFolderDialog();
      break;
    case 'order':
      startOrdering();
      break;
    case 'order-done':
      finishOrdering();
      break;
    case 'folder-go':
      // 폴더 화면: 그 폴더로 들어가거나 위로 (서버가 준 경로만)
      ui.folderDir = el.dataset.dir || '';
      loadFolders()
        .then(() => render(true))
        .catch(() => {});
      break;
    case 'more':
      moreEvents();
      break;
    default:
  }
}

function onClick(e) {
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

/** PC 의 세션 화면인가 (순서 편집 중이 아닐 때) */
const pcSessions = () => frameKind() === 'pc' && ui.tab === 'sessions' && !ui.ordering;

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
