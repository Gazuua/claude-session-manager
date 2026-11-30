/* 틀 (SPEC 14.1): 폰(폭 700px 이하) = 위 띠 + 본문 + 아래 탭 · PC = 위 줄 + 사이드바 + 본문
 * - 본문은 바뀐 것이 있을 때만 다시 그린다 · 창 · 메뉴가 열려 있거나 고르기 칸을 만지는 중이면 본문을 두고 둔다
 * - 겹치는 것(창 · 시트 · 팝업)은 한 번에 하나 (ui.layer) · 내용은 dialogs.js
 * - 토스트: 동작 · 이름 한 줄 */
import { ui, data, net, TABS, POLL_MS, isPhone, navTab } from './state.js';
import { alertsOf, masterOf } from './watch.js';
import { I, day } from './fmt.js';
import { sessionsScreen } from './screens/sessions.js';
import { foldersScreen } from './screens/folders.js';
import { resScreen } from './screens/res.js';
import { logScreen } from './screens/log.js';
import { settingsScreen } from './screens/settings.js';
import { layerHtml } from './dialogs.js';

let frame = null; // 'phone' | 'pc' | null (다시 만들기)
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
  return TABS.map(([k, ic, n]) =>
    phone
      ? `<button type="button" data-tab="${k}" class="${navTab(ui.tab) === k ? 'on' : ''}">${I(ic)}${n}</button>`
      : `<a href="#${k}" data-tab="${k}" class="${navTab(ui.tab) === k ? 'on' : ''}">${I(ic)}<span>${n}</span></a>`,
  ).join('');
}

function buildFrame(phone) {
  const app = document.getElementById('app');
  app.innerHTML = phone
    ? `<div class="phone"><div class="ph-top"><span class="num" id="top-date"></span><span class="ph-title" id="top-title"></span><span class="sync-st" id="sync"></span></div><div class="ph-body" id="scr"></div><nav class="ph-tabs" id="tabs">${tabsHtml(true)}</nav><div id="layer"></div></div>`
    : `<div class="pc"><div class="proto"><span class="sync-st" id="sync"></span><span class="sync-sub" id="sync-sub"></span></div><div class="app"><aside class="side"><div class="brand">세션 매니저</div><nav id="tabs">${tabsHtml(false)}</nav></aside><div class="main"><main class="content" id="scr"></main></div></div><div id="layer"></div></div>`;
  frame = phone ? 'phone' : 'pc';
  lastHtml = '';
  renderLayer();
}

/** 종합 등 (SPEC 14.2 · 어느 탭에서든 보인다): 끊김 · 연결 중 → 그것 / 붙어 있으면 볼 일 수 — 정상(초록) · 확인 n (이상이 섞였으면 빨강 · 아니면 강조색)
 *  PC 는 옆에 「연결 · n초 전」 */
function syncText() {
  const now = Date.now();
  if (!net.ok) return net.fail ? ['bad', '끊김', ''] : ['busy', '연결 중', ''];
  // 다시 보인 직후 (앱을 다시 열었다 · 뒤에 있던 탭): 첫 답이 오기 전에는 끊김이 아니다
  if (net.shownAt > net.ok && net.shownAt >= net.fail && now - net.shownAt < POLL_MS * 3) return ['busy', '연결 중', ''];
  if (net.fail > net.ok || now - net.ok > POLL_MS * 3) return ['bad', '끊김', ''];
  const m = masterOf(alertsOf(data.status));
  return [m.lv, m.n ? `확인 ${m.n}` : '정상', `연결 · ${Math.max(1, Math.round((now - net.ok) / 1000))}초 전`];
}

export function updateTop() {
  const [cls, txt, sub] = syncText();
  const el = document.getElementById('sync');
  if (el) {
    el.className = `sync-st ${cls}`;
    el.textContent = txt;
    // 볼 일이 있으면 누를 수 있다 → 세션 화면 (이상 목록이 거기 있다)
    if (cls === 'warn' || (cls === 'bad' && sub)) el.dataset.tab = 'sessions';
    else delete el.dataset.tab;
  }
  const s = document.getElementById('sync-sub');
  if (s) s.textContent = sub;
  const d = document.getElementById('top-date');
  if (d) d.textContent = day(data.status ? data.status.now : Date.now());
  const t = document.getElementById('top-title');
  if (t) t.textContent = TABS.find((x) => x[0] === navTab(ui.tab))[2]; // 폴더 화면은 세션 탭 밑이다
}

/** 본문을 다시 그리지 않을 때: 창 · 메뉴가 열려 있거나 · 순서를 끄는 중이거나 · 표의 고르기 칸을 만지는 중 · 무엇을 누르고 있는 중 (1.5초까지 — 뗀 것을 놓쳐도 멈춰 있지 않게) */
function frozen() {
  if (ui.layer || ui.menu || ui.dragging) return true;
  if (ui.pressAt && Date.now() - ui.pressAt < 1500) return true;
  const a = document.activeElement;
  return !!(a && a.tagName === 'SELECT' && a.closest('#scr'));
}

export function render(force = false) {
  const phone = isPhone();
  document.documentElement.classList.toggle('is-phone', phone);
  if (frame !== (phone ? 'phone' : 'pc')) buildFrame(phone);
  const tabs = document.getElementById('tabs');
  if (tabs) tabs.querySelectorAll('[data-tab]').forEach((b) => b.classList.toggle('on', b.dataset.tab === navTab(ui.tab)));
  updateTop();
  if (!force && frozen()) return;
  const html = data.status ? screen(phone) : '';
  if (html !== lastHtml) {
    document.getElementById('scr').innerHTML = html;
    // 순서 편집에서 키로 옮기던 손잡이는 다시 그려도 그 손잡이에 머문다
    const g = ui.focusGrip && [...document.querySelectorAll('[data-grip]')].find((x) => x.dataset.grip === ui.focusGrip);
    if (g) g.focus();
    lastHtml = html;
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
export function openLayer(layer) {
  if (!ui.layer) ui.lastFocus = document.activeElement;
  ui.layer = layer;
  ui.menu = null;
  renderLayer();
  render(true);
}

export function closeLayer() {
  ui.layer = null;
  renderLayer();
  render(true);
  const f = ui.lastFocus;
  ui.lastFocus = null;
  if (f && document.contains(f) && f.focus) f.focus();
}

export function renderLayer() {
  const el = document.getElementById('layer');
  if (!el) return;
  const L = ui.layer;
  el.innerHTML = L ? layerHtml(L) : '';
  if (!L) return;
  const target = el.querySelector('[data-autofocus]') || el.querySelector('.modal, .edm, .pop');
  if (target && target.focus) target.focus();
}
