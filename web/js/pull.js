/* 당겨서 새로 읽기 (폰 · 2026-12-02 사용자 요청 「앱에다 아래로 당겼을 때 새로고침」)
 * 폰 화면은 본문(#scr)이 그 안에서 내려가서 브라우저의 당겨서 새로고침이 안 뜨고, 앱(WebView)에는 아예 없다
 * 본문 맨 위에서 아래로 당겼다 놓으면 지금 한 번 읽는다 (pollFresh) — 화면 파일이 바뀌었으면 그 읽기가 새로 받는다 (api.js)
 * 창 · 메뉴가 열렸거나 순서를 바꾸는 중에는 하지 않는다 · 표시는 위 띠 아래의 작은 원 하나 (당기면 내려오고 · 놓을 만큼 당기면 강조색 · 읽는 동안 돈다) */
import { ui, net, isPhone } from './state.js';
import { I } from './fmt.js';
import { pollFresh } from './api.js';

const START = 8; // 이만큼 내려가야 당기는 것으로 본다 (누름 · 가로 밀기와 가르기)
const READY = 64; // 놓으면 읽는 거리 (당긴 거리의 반만 움직인다)
const MAX = 96;
const MIN_SPIN_MS = 500; // 너무 빨리 끝나도 돈 것이 보이게
const MAX_SPIN_MS = 10_000; // 읽기 제한 시간 (api.js GET_TIMEOUT_MS)

let y0 = null; // 당기기 시작한 곳 (null = 안 당김)
let x0 = 0;
let pulling = false;
let dist = 0;
let busy = false;

const scr = () => document.getElementById('scr');
function mark() {
  let el = document.getElementById('ptr');
  if (!el) {
    el = document.createElement('div');
    el.id = 'ptr';
    el.className = 'ptr';
    el.setAttribute('aria-hidden', 'true');
    el.innerHTML = I('refresh');
    document.body.appendChild(el);
  }
  return el;
}
function show(d, ready) {
  const el = mark();
  const top = scr().getBoundingClientRect().top;
  el.style.top = `${top + 8}px`;
  el.style.transform = `translateY(${d - 44}px) rotate(${d * 3}deg)`;
  el.style.opacity = String(Math.min(1, d / READY));
  el.classList.toggle('on', ready);
}
function hide() {
  const el = document.getElementById('ptr');
  if (!el) return;
  el.classList.remove('on', 'spin');
  el.style.transform = 'translateY(-44px)';
  el.style.opacity = '0';
}
const can = () => isPhone() && !ui.layer && !ui.menu && !ui.ordering && !busy;

function refresh() {
  busy = true;
  const el = mark();
  el.classList.add('on', 'spin');
  el.style.transform = `translateY(${READY - 44}px)`;
  el.style.opacity = '1';
  const t0 = Date.now();
  pollFresh();
  const done = () => {
    const t = Date.now() - t0;
    if ((net.inflight || t < MIN_SPIN_MS) && t < MAX_SPIN_MS) return void setTimeout(done, 100);
    busy = false;
    hide();
  };
  setTimeout(done, 100);
}

export function bindPull() {
  document.addEventListener(
    'touchstart',
    (e) => {
      const s = scr();
      y0 = null;
      if (!s || !can() || e.touches.length !== 1 || !s.contains(e.target) || s.scrollTop > 0) return;
      y0 = e.touches[0].clientY;
      x0 = e.touches[0].clientX;
      pulling = false;
      dist = 0;
    },
    { passive: true },
  );
  document.addEventListener(
    'touchmove',
    (e) => {
      if (y0 === null) return;
      const s = scr();
      const dy = e.touches[0].clientY - y0;
      const dx = Math.abs(e.touches[0].clientX - x0);
      if (!pulling && (dy <= 0 || dx > dy || s.scrollTop > 0)) {
        if (dy < 0 || dx > START || s.scrollTop > 0) y0 = null; // 위로 밀거나 · 가로로 밀거나 · 이미 내려가 있으면 아니다
        return;
      }
      if (!pulling && dy < START) return;
      pulling = true;
      e.preventDefault(); // 본문이 같이 끌려 튀지 않게
      dist = Math.min(MAX, Math.max(0, dy - START) / 2);
      show(dist, dist >= READY);
    },
    { passive: false },
  );
  const end = () => {
    if (y0 === null) return;
    y0 = null;
    if (!pulling) return;
    pulling = false;
    if (dist >= READY && can()) refresh();
    else hide();
  };
  document.addEventListener('touchend', end, { passive: true });
  document.addEventListener('touchcancel', end, { passive: true });
}
