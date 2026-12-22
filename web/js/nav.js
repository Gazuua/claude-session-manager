/* 화면 이동 (SPEC 14.2): 탭 · 탭 밑의 화면(폴더) · 설정의 항목 · 주소 — events.js 에서 나눔
 * 주소(#탭 · #settings/항목 · #folders)와 화면을 맞춘다 · 눌러 들어간 화면은 주소 기록에 남겨 뒤로 키로 나온다
 * 자원 화면의 선: 올리거나 누른 자리의 값 */
import { ui, data, SUB, isScreen, SET_PAGES, routeFromHash } from './state.js';
import { poll, pollRes } from './api.js';
import { render, frameKind } from './frame.js';

const scrollTop = () => {
  const scr = document.getElementById('scr');
  if (scr && frameKind() === 'phone') scr.scrollTop = 0;
  else window.scrollTo(0, 0);
};

/** 탭을 바꾼다 — 탭을 누르면 그 화면의 처음으로 (설정은 항목 목록) · fromRoute = 주소가 바뀌어서 온 것 (주소 · 설정 항목은 이미 맞다) */
export function setTab(t, fromRoute = false) {
  if (!isScreen(t)) return;
  const from = ui.tab;
  // 탭 밑의 화면(폴더)에서 「‹ 세션」: 눌러 들어온 것이면 뒤로 (주소 기록이 맞게 → route())
  if (!fromRoute && ui.subPushed && SUB[from] === t) {
    ui.subPushed = false;
    history.back();
    return;
  }
  ui.tab = t;
  ui.menu = null;
  ui.ordering = false; // 순서 편집은 그 화면에서만
  ui.picking = false; // 여러 개 고르기도 (SPEC 12.8)
  ui.picks = [];
  ui.focusGrip = null;
  if (t !== 'res') {
    data.res = null; // 자원 값은 그 화면에서만 (돌아오면 새로 읽는다)
    ui.resHover = null;
  }
  if (!fromRoute) {
    ui.setPage = null;
    ui.setPushed = false;
    if (SUB[t] === from) {
      history.pushState(null, '', `#${t}`); // 탭 밑의 화면으로 들어간다 — 뒤로 키로 나온다
      ui.subPushed = true;
    } else {
      ui.subPushed = false;
      if (location.hash !== `#${t}`) history.replaceState(null, '', `#${t}`);
    }
  }
  scrollTop();
  render(true);
  poll();
  pollRes(true);
}

/** 주소가 바뀌었다 (뒤로 · 앞으로 · 주소 창): 탭과 설정 항목을 주소대로 */
export function route() {
  const [t, p] = routeFromHash();
  ui.setPage = p;
  if (!p) ui.setPushed = false;
  if (!SUB[t]) ui.subPushed = false;
  setTab(t, true);
}

/** 설정의 항목을 연다 (SPEC 14.2): 폰은 들어간다 — 주소 기록에 남겨 뒤로 키로 나온다 · PC 는 옆에 펼친다 (기록을 쌓지 않는다) */
export function openSetPage(key) {
  if (!SET_PAGES.includes(key) || ui.setPage === key) return;
  const phone = frameKind() === 'phone';
  if (phone && !ui.setPage) {
    history.pushState(null, '', `#settings/${key}`);
    ui.setPushed = true;
  } else history.replaceState(null, '', `#settings/${key}`);
  ui.setPage = key;
  if (phone) scrollTop();
  render(true);
}

/** 설정 첫 화면으로 (폰의 「‹ 설정」): 눌러 들어온 것이면 뒤로 (주소 기록이 맞게) · 주소로 바로 온 것이면 그 자리에서 */
export function closeSetPage() {
  if (ui.setPushed) {
    ui.setPushed = false;
    history.back(); // → 주소가 바뀜 → route()
    return;
  }
  ui.setPage = null;
  history.replaceState(null, '', '#settings');
  scrollTop();
  render(true);
}

/** 자원 화면의 선 (SPEC 14.15): 올리거나 누른 자리의 값 — 그림 밖이면 지운다 */
export function chartHover(e) {
  if (ui.tab !== 'res' || ui.pulling) return; // 당겨서 새로 읽는 중에는 다시 그리지 않는다
  const plot = e.target && e.target.closest ? e.target.closest('.rs-plot') : null;
  let i = null;
  if (plot) {
    const b = plot.getBoundingClientRect();
    const n = Number(plot.dataset.n) || 0;
    if (b.width > 0 && n > 1) i = Math.max(0, Math.min(n - 1, Math.round(((e.clientX - b.left) / b.width) * (n - 1))));
  }
  if (i === ui.resHover) return;
  ui.resHover = i;
  render(true);
}
