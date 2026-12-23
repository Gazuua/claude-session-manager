/* 틀 (SPEC 14.1 · 디자인 v4): 폰(폭 700px 이하) = 위 띠 + 본문 + 아래 탭 (종이 한 장) · PC = 레일 + 본문
 * - 본문은 바뀐 것이 있을 때만 다시 그린다 · 창이 열려 있거나 고르기 칸을 만지는 중이면 본문을 두고 둔다
 * - 다시 그려도 그 자리 그대로: 포커스는 같은 data-* 열쇠의 요소로 · 창 몸의 스크롤은 그대로 (리뷰 2026-12-02)
 * - 겹치는 것(창 · 시트 · 팝업)은 한 번에 하나 (ui.layer) · 내용은 dialogs.js · 입력이 없는 것(시트 · 셸 목록)은 새 값으로 다시 그린다
 * - 끊기면 본문은 마지막으로 읽은 값 — 흐리게 (#scr.stale) · 위 띠에 언제 값인지
 * - 토스트: 동작 · 이름 한 줄 */
import { ui, data, net, TABS, SUB, POLL_MS, isPhone, navTab, slotOf, paneSlot, can } from './state.js';
import { alertsOf, masterOf } from './watch.js';
import { I, esc, ago } from './fmt.js';
import { sessionsScreen, topAdd } from './screens/sessions.js';
import { foldersScreen } from './screens/folders.js';
import { resScreen } from './screens/res.js';
import { logScreen } from './screens/log.js';
import { settingsScreen, setPageName } from './screens/settings.js';
import { layerHtml } from './dialogs.js';
import { setZoomFrame } from './zoom.js';

let frame = null; // 'phone' | 'pc' | null (다시 만들기)
let addIn = null; // 위 띠의 「추가」를 넣은 자리 · 넣은 글자
let addHtml = '';
let titleHtml = null; // 위 띠의 이름 자리에 넣은 글자
let lastHtml = '';
let toastTimer = null;

export const frameKind = () => frame;
/** 폭이 바뀌면 틀을 다시 만든다 */
export function resetFrame() {
  frame = null;
}

export function toast(text) {
  const el = document.getElementById('toast');
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2400);
}

function tabsHtml(phone) {
  return TABS.map(([k, ic, n]) => {
    const on = navTab(ui.tab) === k;
    const cur = on ? ' aria-current="page"' : '';
    // 볼 일 수 (세션 탭 · 어느 화면에서든 보인다 — updateBadge)
    const badge = k === 'sessions' ? `<b class="${phone ? 'ph-badge' : 'nv-n'} num" id="alerts-n" role="img" hidden></b>` : '';
    return phone ? `<button type="button" data-tab="${k}" class="${on ? 'on' : ''}"${cur}>${I(ic)}${n}${badge}</button>` : `<a href="#${k}" data-tab="${k}" class="${on ? 'on' : ''}"${cur} title="${n}">${I(ic)}<span>${n}</span>${badge}</a>`;
  }).join('');
}

/* 틀 (hyper_hq 디자인 v4 · 2026-12-23 · DESIGN 2.6)
 * - PC: 레일 76 (마크 · 메뉴 넷 · 바닥에 연결 점과 배율 — 끊겼을 때만 글자와 「2분 전」)은 화면에 붙어 있고, 화면 머리(.ph)는 본문 맨 위에 붙는다
 * - 볼 일 수는 「세션」 메뉴의 배지 (PC 레일 · 폰 아래 탭 — 전에는 위 띠 · 사이드바 바닥의 「확인 n」)
 *        굴리면 머리 아래 선 (.pc.ph-stuck · 문서 맨 위 감지점이 화면 밖이면)
 * - PC 사이드바 바닥 둘째 줄: 배율 [− 100% +] (zoom.js · 원본은 상태와 한 줄이지만 「연결 · n초 전」까지 들어가지 않는다)
 * - 폰: 위 띠 [화면 이름 · 아래 단계면 ‹ 이름] ··· [연결 점] [주 추가] · 본문 · 아래 탭 */
const ZOOM_BOX = '<span class="uiz" id="uiz"><button type="button" data-uiz="-1" title="축소 · Ctrl −" aria-label="축소">−</button><button type="button" id="uizV"></button><button type="button" data-uiz="1" title="확대 · Ctrl +" aria-label="확대">+</button></span>';
let stuckIo = null;
function buildFrame(phone) {
  const app = document.getElementById('app');
  if (stuckIo) stuckIo.disconnect();
  stuckIo = null;
  app.innerHTML = phone
    ? `<div class="phone"><div class="ph-top"><span class="ph-title" id="top-title"></span><span class="sync-st" id="sync"></span><span class="ph-more-slot" id="top-slot"></span></div><div class="ph-body" id="scr"></div><nav class="ph-tabs" id="tabs">${tabsHtml(true)}</nav><div id="layer"></div></div>`
    : `<i class="stuck-probe" id="stuck-probe" aria-hidden="true"></i><div class="pc" id="pc"><div class="app"><aside class="side"><a class="sd-brand" href="#sessions" data-tab="sessions" title="Session Manager" aria-label="Session Manager"><span class="sd-mk">${I('list')}</span></a><nav id="tabs">${tabsHtml(false)}</nav><div class="sd-foot"><div class="sd-st"><span class="sync-st" id="sync"></span><span class="sync-sub" id="sync-sub"></span></div>${ZOOM_BOX}</div></aside><section class="main"><main class="content" id="scr"></main></section></div><div id="layer"></div></div>`;
  frame = phone ? 'phone' : 'pc';
  lastHtml = '';
  titleHtml = null;
  if (!phone && typeof IntersectionObserver !== 'undefined') {
    const pc = document.getElementById('pc');
    stuckIo = new IntersectionObserver(([e]) => pc.classList.toggle('ph-stuck', !!e && !e.isIntersecting));
    stuckIo.observe(document.getElementById('stuck-probe'));
  }
  setZoomFrame(!phone);
  renderLayer();
}

/** 마지막으로 읽은 지 얼마나 — 1분 아래는 초 (3초 전 · 2분 전 · 1시간 전) · 반올림한 초로 단위를 고른다 (59.5초가 「방금 전」으로 한 번 뜨던 것 · 2차 리뷰) */
const since = (ms) => {
  const s = Math.max(1, Math.round(ms / 1000));
  return s < 60 ? `${s}초 전` : `${ago(s * 1000)} 전`;
};

/** 연결 (어느 탭에서든 보인다) → [등, 글, PC 의 둘째 줄, 끊김]: 정상(초록 점) · 연결 중 · 끊김 — 본문이 언제 값인지 (PC 는 아래 줄 「2분 전」 · 폰은 「끊김 · 2분 전」)
 *  볼 일 수는 여기 섞지 않는다 — 「세션」 메뉴의 배지 (updateBadge) */
function syncText() {
  const now = Date.now();
  if (!net.ok) return net.fail ? ['bad', '끊김', '', true] : ['busy', '연결 중', '', false];
  // 다시 보인 직후 (앱을 다시 열었다 · 뒤에 있던 탭): 첫 답이 오기 전에는 끊김이 아니다
  if (net.shownAt > net.ok && net.shownAt >= net.fail && now - net.shownAt < POLL_MS * 3) return ['busy', '연결 중', '', false];
  const at = since(now - net.ok);
  if (net.fail > net.ok || now - net.ok > POLL_MS * 3) return ['bad', frame === 'phone' ? `끊김 · ${since(now - net.ok)}` : '끊김', at, true];
  return ['good', '정상', '', false];
}

/** 볼 일 수 (SPEC 14.2 종합 등): 「세션」 메뉴의 배지 — 이상이 섞였으면 빨강 · 아니면 강조색 · 없으면 없음 (끊긴 동안에는 마지막 값 그대로) */
function updateBadge() {
  const el = document.getElementById('alerts-n');
  if (!el) return;
  const m = masterOf(alertsOf(data.status));
  el.hidden = !m.n;
  el.textContent = m.n ? String(m.n) : '';
  el.classList.toggle('bad', m.lv === 'bad');
  el.setAttribute('aria-label', `확인 ${m.n}`); // 낭독기: 「세션 확인 7」
}

/** 폰 위 띠의 이름: 탭 이름 · 한 단계 아래면 「‹ 폴더」 · 「‹ 알림」 (전에는 띠에 탭 이름 · 본문에 「‹ 설정 알림」 줄이 또 있었다) */
function topTitle() {
  const back = (attr, name) => `<button type="button" class="ph-back" ${attr} aria-label="뒤로">${I('right', 'flip')}</button>${esc(name)}`;
  if (SUB[ui.tab]) return back(`data-tab="${SUB[ui.tab]}"`, '폴더');
  if (ui.tab === 'settings' && ui.setPage && setPageName(ui.setPage)) return back('data-act="set-back"', setPageName(ui.setPage));
  return esc(TABS.find((x) => x[0] === navTab(ui.tab))[2]);
}

export function updateTop() {
  const [cls, txt, sub, off] = syncText();
  const el = document.getElementById('sync');
  if (el) {
    el.className = `sync-st ${cls}`;
    // 글자는 span 안 — 폰 위 띠가 모자라면 점만 남긴다 (fitTop · 이름표는 aria-label)
    if (el.textContent !== txt) el.innerHTML = `<span>${txt}</span>`;
    el.setAttribute('aria-label', txt);
    el.title = net.ok ? `${txt} · ${since(Date.now() - net.ok)}` : txt;
  }
  updateBadge();
  const s = document.getElementById('sync-sub');
  if (s) s.textContent = sub;
  // 끊김: 본문은 마지막으로 읽은 값 — 흐리게 (단추는 그대로 · 다시 붙는 순간 깜빡이지 않게)
  const scr = document.getElementById('scr');
  if (scr) scr.classList.toggle('stale', off && !!data.status);
  const t = document.getElementById('top-title');
  if (t) {
    const html = topTitle();
    if (html !== titleHtml) t.innerHTML = titleHtml = html; // 바뀔 때만 (누르는 사이 「‹」를 새로 만들지 않게)
  }
  // 폰 · 탭 없는 화면의 주 추가는 위 띠 끝 작은 채운 단추 (hyper_hq v3 6.4 「폰」) — 세션 화면의 「추가」(폴더 화면으로)
  const slot = document.getElementById('top-slot');
  if (slot) {
    const add = topAdd();
    // 넣은 글자와 견준다 — innerHTML 로 되읽으면 브라우저가 고쳐 쓴 글자라 늘 달라서 읽을 때마다 단추를 새로 만들었다 (포커스가 빠지고 누름이 가끔 안 먹었다 · 2026-12-22 리뷰)
    if (addIn !== slot || addHtml !== add) {
      slot.innerHTML = add;
      addIn = slot;
      addHtml = add;
    }
  }
  fitTop();
}

/** 폰 위 띠가 모자라면 (hyper_hq useTopFit · 사용자 폰 폭 384 · 글자 115%): 연결은 점만 · 화면 이름은 지킨다 */
function fitTop() {
  const top = document.querySelector('.phone .ph-top');
  if (!top) return;
  const over = () => top.scrollWidth > top.clientWidth + 1;
  top.removeAttribute('data-fit');
  if (over()) top.setAttribute('data-fit', 'dot');
}

/* ───── 다시 그려도 그 자리 ───── */

/** 요소의 열쇠: 태그 + data-* 전부 + 같은 열쇠 가운데 몇째인지 (같은 동작이 표 · 상세에 둘 있을 때) — data-* 가 없으면 null */
function focusKey(el, root) {
  if (!el || !root || el === root || !el.attributes || !root.contains(el)) return null;
  const attrs = [...el.attributes].filter((a) => a.name.startsWith('data-')).map((a) => [a.name, a.value]);
  if (!attrs.length) return null;
  const k = { tag: el.tagName, attrs, i: 0 };
  k.i = Math.max(0, keyed(root, k, false).indexOf(el));
  return k;
}

/** 열쇠에 맞는 요소들 — loose = data-v 는 빼고 (스위치의 data-v 는 누르면 될 값이라 누르면 바뀐다) */
function keyed(root, k, loose) {
  const want = loose ? k.attrs.filter(([n]) => n !== 'data-v') : k.attrs;
  return [...root.getElementsByTagName(k.tag)].filter((x) => want.every(([n, v]) => x.getAttribute(n) === v));
}

/** 열쇠의 요소에 포커스 (화면은 움직이지 않게) → 했으면 true */
function refocus(root, k) {
  if (!k || !root) return false;
  for (const loose of [false, true]) {
    const list = keyed(root, k, loose);
    const el = list[k.i] || list[0];
    if (el && el.focus) {
      el.focus({ preventScroll: true });
      if (document.activeElement === el) return true;
    }
  }
  return false;
}

/** 고르기 칸을 만진 때 (누름 · 키 · 0 = 안 만짐): 펼친 목록이 다시 그리기에 닫히지 않게 그동안 본문을 둔다 — 포커스만 남은 칸은 막지 않는다
 *  바꾼 값 · 떠남 · Esc 뒤에는 바로 푼다 · 마지막 만짐 뒤 60초가 넘어도 푼다 (펼친 목록 안의 움직임 · 닫는 Esc 는 페이지로 안 올 수 있다 — 포커스만 남아 멈추지 않게)
 *  전에는 만진 뒤 10초뿐이라 오래 펼쳐 두면 다시 그려져 닫혔다 (2차 리뷰) */
let selectAt = 0;
const SELECT_HOLD_MS = 60_000;
export function bindFrame() {
  const isSel = (e) => !!e.target && e.target.tagName === 'SELECT';
  const touch = (e) => {
    if (isSel(e)) selectAt = e.type === 'keydown' && e.key === 'Escape' ? 0 : Date.now();
  };
  const done = (e) => {
    if (isSel(e)) selectAt = 0;
  };
  document.addEventListener('pointerdown', touch, true);
  document.addEventListener('keydown', touch, true);
  document.addEventListener('change', done, true);
  document.addEventListener('focusout', done, true);
  // 손가락이 닿아 있거나 무엇이 구르는 중 (굴리기 시작하면 pointercancel 이 와서 pressing 이 풀린다)
  const on = () => (ui.touchAt = Date.now());
  const off = (e) => {
    if (!e.touches || !e.touches.length) ui.touchAt = 0;
  };
  for (const t of ['touchstart', 'touchmove']) document.addEventListener(t, on, { capture: true, passive: true });
  for (const t of ['touchend', 'touchcancel']) document.addEventListener(t, off, { capture: true, passive: true });
  document.addEventListener('scroll', () => (ui.scrollAt = Date.now()), { capture: true, passive: true });
}
/** 시트를 굴리는 중인가 (손을 뗀 뒤 미끄러지는 동안도) — 그때 시트를 갈아 끼우면 스크롤이 거기서 멈춘다 (2026-12-22 리뷰) */
const rolling = () => Date.now() - (ui.touchAt || 0) < 3000 || Date.now() - (ui.scrollAt || 0) < 300;

/** 무엇을 누르고 있는 중 (1.5초까지 — 뗀 것을 놓쳐도 멈춰 있지 않게) */
const pressing = () => !!ui.pressAt && Date.now() - ui.pressAt < 1500;

/** 본문을 다시 그리지 않을 때: 창이 열려 있거나 · 순서를 끄는 중이거나 · 누르고 있는 중 · 고르기 칸을 만지는 중
 *  열린 ⋯ 메뉴는 막지 않는다 (ui.menu 로 다시 그려도 열린 채다) */
function frozen() {
  if (ui.layer || ui.dragging || ui.pulling || pressing()) return true; // pulling = 당겨서 새로 읽는 중 (pull.js · 다시 그리면 끌기가 끊긴다)
  const a = document.activeElement;
  return !!(a && a.tagName === 'SELECT' && a.closest('#scr') && Date.now() - selectAt < SELECT_HOLD_MS);
}

/** 본문 안에서 따로 구르는 곳: 다시 그려도 보던 자리 그대로 — 값이 바뀔 때마다 맨 위로 튀었다 (2026-12-22 리뷰)
 *  [자리, 무엇을 보고 있나] — 보는 것이 바뀌면 처음부터 (다른 세션의 상세 · 다른 메뉴 · 다른 화면의 옆 칸)
 *  따로 구르는 곳을 새로 만들면 여기에 더한다 (디자인 v4 의 로그 옆 칸이 빠져 고를 때마다 맨 위로 갔다 · 2026-12-23 리뷰) */
const SPOTS = [
  ['.pn-detail', () => (paneSlot() || {}).id],
  ['.pn-stick', () => ui.tab],
  ['.grp-row', () => ''],
  ['.grp-seg', () => ''],
  ['.mmenu', () => ui.menu],
];
let spotKeys = [];
function takeSpots(root) {
  const keys = SPOTS.map(([, key]) => key());
  const was = SPOTS.map(([s], i) => {
    const x = keys[i] === spotKeys[i] && root.querySelector(s);
    return x ? [x.scrollTop, x.scrollLeft] : null;
  });
  spotKeys = keys;
  return was;
}
function putSpots(root, was) {
  was.forEach((p, i) => {
    const x = p && (p[0] || p[1]) && root.querySelector(SPOTS[i][0]);
    if (!x) return;
    x.scrollTop = p[0];
    x.scrollLeft = p[1];
  });
}
/** 위로 편 메뉴(표의 아래쪽 줄)가 화면 위로 넘치면 그만큼 줄여 안에서 구르게 — 위로 넘친 것은 스크롤로도 못 본다 */
function fitMenu(root) {
  const m = root.querySelector('.mm-up .mmenu');
  if (!m) return;
  const r = m.getBoundingClientRect();
  if (r.top >= 8 || !m.offsetHeight) return;
  m.style.maxHeight = `${Math.max(160, (r.height + r.top - 8) / (r.height / m.offsetHeight))}px`; // 화면 배율(zoom)만큼 되돌린 값
  m.style.overflowY = 'auto';
}

export function render(force = false) {
  const phone = isPhone();
  document.documentElement.classList.toggle('is-phone', phone);
  if (frame !== (phone ? 'phone' : 'pc')) buildFrame(phone);
  const tabs = document.getElementById('tabs');
  if (tabs)
    tabs.querySelectorAll('[data-tab]').forEach((b) => {
      const on = b.dataset.tab === navTab(ui.tab);
      b.classList.toggle('on', on);
      if (on) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    });
  updateTop();
  refreshLayer();
  if (!force && frozen()) return;
  const html = data.status ? screen(phone) : '';
  if (html !== lastHtml) {
    const scr = document.getElementById('scr');
    const k = focusKey(document.activeElement, scr);
    const was = takeSpots(scr);
    scr.innerHTML = html;
    lastHtml = html;
    if (ui.menu) fitMenu(scr);
    putSpots(scr, was);
    // 순서 편집에서 키로 옮기던 손잡이 · 그 밖에는 포커스가 있던 요소(같은 열쇠)에 머문다
    const g = ui.focusGrip && [...document.querySelectorAll('[data-grip]')].find((x) => x.dataset.grip === ui.focusGrip);
    if (g) g.focus();
    else refocus(scr, k);
  }
  if (phone) fitNames(document.getElementById('scr')); // 다시 그리지 않아도 (폭 · 글자 배율이 바뀜) — 원래 이름으로 되돌리고 다시 잰다
}

/** 세션 이름이 칸을 넘치면 가운데를 줄인다 — 끝 세 글자는 남김 (`sample_app_s…-w2` · 2026-12-07)
 *  끝만 다른 세션(*-wt1 · *-wt2)을 가르려고 (DESIGN 7 「잘리지 않게」 — 사용자 폰 384 · 글자 115% 에서 20자 이름 + 긴 상태가 끝 두 글자를 먹었다)
 *  폰 세션 줄 · 폴더 줄의 이름 (PC 표의 이름 칸은 20자가 들어가는 폭) · 전체 이름은 상세에 · 같은 task 안에서 되돌리고 줄여 깜빡이지 않는다 */
const TAIL = 3;
function fitNames(root) {
  if (!root) return;
  for (const el of root.querySelectorAll('.srow-t, .row2-t > .nm')) {
    const full = el.dataset.full || el.textContent;
    el.textContent = full;
    const fits = () => el.scrollWidth <= el.clientWidth;
    if (full.length <= TAIL + 2 || fits()) continue;
    el.dataset.full = full;
    let lo = 1;
    let hi = full.length - TAIL - 1;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      el.textContent = `${full.slice(0, mid)}…${full.slice(-TAIL)}`;
      if (fits()) lo = mid;
      else hi = mid - 1;
    }
    el.textContent = `${full.slice(0, lo)}…${full.slice(-TAIL)}`;
  }
}

function screen(phone) {
  switch (ui.tab) {
    case 'folders':
      return foldersScreen(phone);
    case 'res':
      return resScreen(phone);
    case 'log':
      return logScreen(phone);
    case 'settings':
      return settingsScreen(phone);
    default:
      return sessionsScreen(phone);
  }
}

/* ───── 겹치는 것 (창 · 시트 · 팝업) — 한 번에 하나 ───── */

/** 새 값으로 다시 그리는 창: 입력이 없는 것 (세션 상세 · 전체 · 모델 상세 시트 · 셸 목록) — 확인 · 편집 창은 연 때 그대로 */
const LIVE = ['sheet', 'dash', 'shells'];
const SCROLLS = ['.sheet-bg', '.sheet', '.edm-bg', '.edm-b', '.modal-bg', '.pop-bg'];
let layerNow = ''; // #layer 에 그려 둔 것
let layerFocus = null; // 창 안에서 포커스가 있던 곳 (다시 그려도 그 자리로 · 보내는 중에 막혀 놓쳐도 기억한다)
let shown = null; // 그려 둔 창
let dropped = null; // 방금 닫은 시트 { layer, focus } — 그 줄의 동작이 연 창은 닫으면 이 시트로 돌아간다 (events.js onLayerClick)

/** 돌아올 수 있는 시트: 세션 상세 · 모델 상세 (전체 메뉴는 아니다) */
const backable = (L) => (L.kind === 'sheet' ? !!slotOf(L.id) : L.kind === 'dash');
const layerEl = () => document.getElementById('layer');
const appEl = () => document.getElementById('app');

/** 시트에서 연 창 (전원 · 설정 · 재시작 · 셸 …): 닫으면 그 시트로 (취소 · 확인 · 저장 뒤 모두 · 리뷰 2026-12-02) — 창을 바꿔 연 것이면 앞 창이 돌아갈 곳을 물려받는다 */
export function openLayer(layer) {
  if (dropped && !layer.back) {
    layer.back = dropped.layer;
    layer.backFocus = dropped.focus;
  } else if (ui.layer && ui.layer.back && !layer.back) {
    layer.back = ui.layer.back;
    layer.backFocus = ui.layer.backFocus;
  }
  if (!ui.layer && !dropped) ui.lastFocus = focusKey(document.activeElement, appEl());
  dropped = null;
  ui.layer = layer;
  ui.menu = null;
  renderLayer(true);
  render(true);
}

export function closeLayer() {
  const L = ui.layer;
  if (L && L.back && layerHtml(L.back)) {
    ui.layer = L.back;
    renderLayer(true);
    refocus(layerEl(), L.backFocus);
    render(true);
    return;
  }
  ui.layer = null;
  renderLayer();
  dropped = null; // 닫은 것이다 (시트의 줄을 누른 것이 아니다)
  render(true);
  const k = ui.lastFocus;
  ui.lastFocus = null;
  refocus(appEl(), k);
}

/** 창을 그린다 — first = 처음 열 때 (자동 포커스) · 그 밖에는 몸의 스크롤과 포커스를 그대로 (고르기 · 스위치를 누를 때마다 맨 위로 · 이름 칸으로 가던 것) */
export function renderLayer(first = false) {
  const el = layerEl();
  if (!el) return;
  const L = ui.layer;
  const a = document.activeElement;
  if (a && a !== el && el.contains(a)) {
    const k = focusKey(a, el);
    if (k || !a.matches('.modal, .edm, .pop')) layerFocus = k;
  }
  const tops = SCROLLS.map((s) => {
    const x = el.querySelector(s);
    return x ? x.scrollTop : 0;
  });
  if (!L && shown && backable(shown)) {
    dropped = { layer: shown, focus: layerFocus };
    queueMicrotask(() => {
      dropped = null;
    });
  }
  shown = L;
  layerNow = L ? layerHtml(L) : '';
  el.classList.toggle('ly-in', !!L && first); // 올라오는 움직임은 처음 열 때만 (다시 그릴 때마다 튀지 않게)
  el.innerHTML = layerNow;
  if (!L || first) layerFocus = null;
  if (!L) return;
  const box = el.querySelector('.modal, .edm, .pop');
  if (first) {
    const target = el.querySelector('[data-autofocus]') || box;
    if (target && target.focus) target.focus();
    return;
  }
  SCROLLS.forEach((s, i) => {
    const x = el.querySelector(s);
    if (x && tops[i]) x.scrollTop = tops[i];
  });
  if (!refocus(el, layerFocus) && box && box.focus) box.focus({ preventScroll: true });
}

/** 새 값으로 다시 그리는 창 (LIVE): 바뀌었을 때만 · 누르는 중 · 보내는 중이 아닐 때 — 그 세션이 없어졌으면 닫는다 */
function refreshLayer() {
  const L = ui.layer;
  if (!L || !LIVE.includes(L.kind) || L.busy || pressing() || rolling()) return;
  const html = layerHtml(L);
  if (!html) closeLayer();
  else if (html !== layerNow) renderLayer();
}
