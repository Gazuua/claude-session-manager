/* 당겨서 새로 읽기 (폰 · 2026-12-02 사용자 요청 「앱에다 아래로 당겼을 때 새로고침」)
 * 폰 화면은 본문(#scr)이 그 안에서 내려가서 브라우저의 당겨서 새로고침이 안 뜨고, 앱(WebView)에는 아예 없다
 * 본문 맨 위에서 아래로 당겼다 놓으면 지금 한 번 읽는다 (pollFresh) — 화면 파일이 바뀌었으면 그 읽기가 새로 받는다 (api.js)
 * 창 · 메뉴가 열렸거나 순서를 바꾸는 중 · 길게 눌러 고르기에 들어간 손가락으로는 하지 않는다 · 표시는 위 띠 아래의 작은 원 하나 (당기면 내려오고 · 놓을 만큼 당기면 강조색 · 읽는 동안 돈다)
 * 부드럽게 (사용자: 「툭툭 끊기듯 동작」 · 2026-12-02):
 *   - 맨 위에서 아래로 움직이는 첫 순간부터 기본 동작을 막는다 — 전에는 8px 까지 두어서 안드로이드의 늘어나는 오버스크롤이 먼저 잡고 같이 끌렸다 (app.css overscroll-behavior 도)
 *   - 그리기는 화면 한 장에 한 번 (requestAnimationFrame) · 자리는 시작할 때 한 번만 잰다 (움직일 때마다 재면 레이아웃을 다시 계산한다)
 *   - 당길수록 무거워진다 (끝에서 툭 멈추지 않게) · 놓으면 제자리로 미끄러진다 (CSS transition)
 *   - 당기는 동안은 5초 새로 읽기가 본문을 다시 그리지 않는다 (ui.pulling · frame.js) */
import { ui, net, isPhone } from './state.js';
import { I } from './fmt.js';
import { pollFresh } from './api.js';

const SLOP = 6; // 이만큼 움직여야 방향을 정한다 (누름 · 가로 밀기와 가르기)
const READY = 64; // 놓으면 읽는 거리
const MAX = 112; // 원이 내려올 수 있는 끝 (점점 무거워져 가까이만 간다)
const RESIST = 170; // 무게: 클수록 손가락을 잘 따라온다
const HIDE = -44; // 숨은 자리 (원 높이 + 여백)
const MIN_SPIN_MS = 500; // 너무 빨리 끝나도 돈 것이 보이게
const MAX_SPIN_MS = 10_000; // 읽기 제한 시간 (api.js GET_TIMEOUT_MS)

let y0 = null; // 당기기 시작한 곳 (null = 안 당김)
let x0 = 0;
let pulling = false;
let dist = 0;
let busy = false;
let frame = 0;
let top = 0;

const scr = () => document.getElementById('scr');
/** 당긴 거리 → 원이 내려온 거리: 처음엔 손가락의 반쯤 · 갈수록 무거워져 MAX 에 다가간다 */
export const damp = (dy) => MAX * (1 - Math.exp(-Math.max(0, dy) / RESIST));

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
function paint() {
  frame = 0;
  const el = mark();
  el.style.top = `${top}px`;
  el.style.transform = `translateY(${dist + HIDE}px) rotate(${dist * 2.5}deg)`;
  el.style.opacity = String(Math.min(1, dist / (READY * 0.6)));
  el.classList.toggle('on', dist >= READY);
}
function schedule() {
  if (!frame) frame = (window.requestAnimationFrame || ((f) => setTimeout(f, 16)))(paint);
}
/** 끌기를 놓았다: 이제부터는 CSS 가 미끄러지게 (drag 를 빼면 transition 이 켜진다) */
function settle(y, opacity) {
  if (frame) (window.cancelAnimationFrame || clearTimeout)(frame);
  frame = 0;
  const el = mark();
  el.classList.remove('drag');
  el.style.transform = `translateY(${y}px)`;
  el.style.opacity = opacity;
}
function hide() {
  const el = document.getElementById('ptr');
  if (!el) return;
  el.classList.remove('on', 'spin');
  settle(HIDE, '0');
}
const can = () => isPhone() && !ui.layer && !ui.menu && !ui.ordering && !busy;

function refresh() {
  busy = true;
  mark().classList.add('on', 'spin');
  settle(READY + HIDE, '1');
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

/** 당기던 것을 거둔다 (읽지 않는다) */
function drop() {
  pulling = false;
  ui.pulling = false;
  hide();
}
function end() {
  if (y0 === null) return;
  y0 = null;
  if (!pulling) return;
  const go = dist >= READY && can();
  drop();
  if (go) refresh();
}

export function bindPull() {
  document.addEventListener(
    'touchstart',
    (e) => {
      const s = scr();
      if (pulling) drop(); // 당기는 중에 다른 손가락이 닿았다 — 거둔다 (안 거두면 본문이 「당기는 중」으로 남아 새 값을 안 그렸다 · 2026-12-22 리뷰)
      y0 = null;
      if (!s || !can() || e.touches.length !== 1 || !s.contains(e.target) || s.scrollTop > 0) return;
      y0 = e.touches[0].clientY;
      x0 = e.touches[0].clientX;
      pulling = false;
      dist = 0;
      top = s.getBoundingClientRect().top + 8; // 시작할 때 한 번만
      // 놓은 것은 처음 닿은 요소에서도 듣는다 — 그 요소가 다시 그려져 사라지면 문서까지 올라오지 않는다 (hold.js 와 같다)
      if (e.target.addEventListener) for (const t of ['touchend', 'touchcancel']) e.target.addEventListener(t, end, { passive: true, once: true });
    },
    { passive: true },
  );
  document.addEventListener(
    'touchmove',
    (e) => {
      if (y0 === null) return;
      if (ui.held) return void (y0 = null); // 길게 눌러 고르기에 들어간 손가락이다 (hold.js) — 당기기가 아니다
      const s = scr();
      const dy = e.touches[0].clientY - y0;
      const dx = Math.abs(e.touches[0].clientX - x0);
      if (!pulling) {
        // 위로 밀거나 · 가로로 밀거나 · 이미 내려가 있으면 당기기가 아니다 (본문이 그대로 내려간다)
        if (dy < 0 || s.scrollTop > 0 || (dx > SLOP && dx > dy)) {
          y0 = null;
          return;
        }
        if (dy > 0 && e.cancelable !== false) e.preventDefault(); // 맨 위에서 아래로 — 첫 순간부터 막는다 (오버스크롤이 먼저 잡지 않게)
        if (dy < SLOP) return;
        pulling = true;
        ui.pulling = true;
        mark().classList.add('drag');
      }
      if (e.cancelable !== false) e.preventDefault();
      dist = damp(dy - SLOP);
      schedule();
    },
    { passive: false },
  );
  document.addEventListener('touchend', end, { passive: true });
  document.addEventListener('touchcancel', end, { passive: true });
}
