/* 폰: 세션 줄을 길게 누르면 고르기 · 그 손가락으로 끌면 지나간 줄까지 (SPEC 12.8 · 사용자 요청 2026-12-05 「폰은 선택 버튼 대신 길게 누르고 있으면 선택으로」 · 「폰은 드래그로 다중선택」)
 * 길게 누름: 누른 채 HOLD_MS 가 지나거나 브라우저가 먼저 알리면(contextmenu — 기기의 길게 누르기 시간) 그 줄을 고른 채 고르기로 들어간다
 *   그 전에 움직이거나(밀기 · 당겨서 새로 읽기) 떼면 보통 누름이다 · 들어간 뒤 손을 뗄 때 오는 누름은 삼킨다 (ui.held · events.js onClick)
 * 끌어 고르기: 길게 누른 손가락을 떼지 않고 끌면 처음 누른 줄부터 손가락 밑의 줄까지 고른다 (되돌아오면 도로 풀린다) · 본문의 끝에 닿으면 본문이 밀린다
 *   고르는 중에도 다시 길게 눌러 끌 수 있다 (그때까지 고른 것은 그대로) · 짧게 누르는 것은 전처럼 하나씩 고르고 푼다
 *   터치의 움직임은 처음 누른 줄로만 온다 (고르면서 다시 그려 그 줄이 문서에서 빠져도) — 그래서 그 줄에 직접 듣고, 끄는 동안 본문이 손가락을 따라 밀리지 않게 거기서 막는다 */
import { ui, data, isPhone, can } from './state.js';
import { holdPick, dragPick } from './actions-slots.js';

const HOLD_MS = 450;
const HOLD_SLOP = 8; // 이만큼 움직이면 누르고 있는 것이 아니다 (px · 안드로이드의 터치 기준과 같다)
const DRAG_EDGE = 56; // 끌어 고를 때 본문의 위 · 아래 끝에서 이 안에 들면 본문이 밀린다 (px)
const DRAG_SPEED = 12; // 그때 한 장에 밀리는 거리의 끝 (px · 끝에 가까울수록 빨라진다)
let hold = null; // 누르고 있는 줄 { id, x, y, timer }
let drag = null; // 끌어 고르는 중 { anchor, base, x, y, frame } (길게 누른 뒤 손을 뗄 때까지)

function holdEnd() {
  if (hold) clearTimeout(hold.timer);
  hold = null;
}
function dragEnd() {
  if (drag && drag.frame) (window.cancelAnimationFrame || clearTimeout)(drag.frame);
  drag = null;
}
/** 길게 누를 수 있는 줄인가 → 그 줄 (폰의 세션 줄 — 고르는 중의 줄도 · 순서 편집 · 창 · 메뉴가 아닐 때 · 세션이 둘 이상 — PC 의 「선택」 단추와 같은 조건) */
function holdTarget(e) {
  if (!isPhone() || ui.tab !== 'sessions' || ui.ordering || ui.layer || ui.menu) return null;
  if (e.isPrimary === false || (e.pointerType === 'mouse' && e.button !== 0)) return null;
  if (!can() || data.status.slots.length < 2) return null;
  return e.target && e.target.closest ? e.target.closest('.srow[data-act="sheet"], .srow[data-act="pick-toggle"]') : null;
}
/** 길게 눌렀다: 그 줄을 고른 채 고르기로 (고르는 중이면 그 줄을 더 고른다) · 이제 그 손가락으로 끌 수 있다
 *  손끝 알림은 따로 주지 않는다 — 안드로이드 WebView · 크롬이 길게 누름에서 스스로 한 번 울린다 (기기의 터치 진동 설정대로 · 길게 누르기 시간에).
 *  전엔 앱에도 알려(csmApp.haptic · 앱 v1.2.5 ~) 두 번 울렸다 — 폰 진동 기록에 0.14초 간격 둘 · 누름 메뉴를 막든 안 막든 같았다 (폰 점검 2026-12-07) */
function holdFire() {
  const h = hold;
  holdEnd();
  if (!h || ui.pulling || ui.layer || ui.menu || ui.ordering) return; // 당기는 중이면 당기기다 (pull.js)
  const base = ui.picking ? ui.picks.filter((id) => id !== h.id) : [];
  if (!holdPick(h.id)) return;
  ui.held = true;
  drag = { anchor: h.id, base, x: h.x, y: h.y, frame: 0 };
}
/** 손가락이 본문의 끝에 가까운가 → 한 장에 밀 거리 (0 = 아니다 · 더 밀 데가 없어도 0) */
function dragPush() {
  const s = document.getElementById('scr');
  if (!drag || !s || !s.getBoundingClientRect) return 0;
  const b = s.getBoundingClientRect();
  const near = drag.y > b.bottom - DRAG_EDGE ? (drag.y - (b.bottom - DRAG_EDGE)) / DRAG_EDGE : drag.y < b.top + DRAG_EDGE ? (drag.y - (b.top + DRAG_EDGE)) / DRAG_EDGE : 0;
  const d = Math.round(Math.max(-1, Math.min(1, near)) * DRAG_SPEED);
  return (d > 0 && s.scrollTop + s.clientHeight < s.scrollHeight - 1) || (d < 0 && s.scrollTop > 0) ? d : 0;
}
/** 손가락이 (x, y) 에 있다 → 처음 누른 줄부터 손가락 밑의 줄까지 고른다 (줄 밖이면 가까운 끝 줄) · 끝에 가까우면 본문을 밀기 시작한다 */
function dragTo(x, y) {
  if (!drag) return;
  drag.x = x;
  drag.y = y;
  const rows = [...document.querySelectorAll('#scr .srow[data-id]')];
  if (!rows.length) return;
  const under = rows.find((r) => y < r.getBoundingClientRect().bottom) || rows[rows.length - 1];
  dragPick(drag.anchor, under.dataset.id, drag.base);
  if (!drag.frame && dragPush()) drag.frame = (window.requestAnimationFrame || ((f) => setTimeout(f, 16)))(dragScroll);
}
function dragScroll() {
  if (!drag) return;
  drag.frame = 0;
  const d = dragPush();
  if (!d) return;
  document.getElementById('scr').scrollTop += d;
  dragTo(drag.x, drag.y); // 밀린 만큼 손가락 밑의 줄이 바뀐다 · 끝에 있는 동안 이어서 민다
}
/** 처음 누른 줄의 touchmove: 끌어 고르는 동안에는 본문이 밀리지 않게 막고 손가락을 따라간다 (그 전에는 그대로 둔다 — 밀기) */
function onHoldTouch(e) {
  if (!drag) return;
  if (e.cancelable !== false) e.preventDefault();
  const t = e.touches && e.touches[0];
  if (t) dragTo(t.clientX, t.clientY);
}
/** 손을 뗐다 (pointerup · pointercancel · 처음 누른 줄의 touchend · touchcancel) */
function holdUp() {
  holdEnd();
  dragEnd();
  if (ui.held) setTimeout(() => (ui.held = false), 300); // 손을 뗀 바로 뒤의 누름만 삼킨다
}

export function bindHold() {
  document.addEventListener('pointerdown', (e) => {
    holdEnd();
    dragEnd();
    ui.held = false;
    const row = holdTarget(e);
    if (!row) return;
    hold = { id: row.dataset.id, x: e.clientX, y: e.clientY, timer: setTimeout(holdFire, HOLD_MS) };
    if (row.addEventListener) {
      row.addEventListener('touchmove', onHoldTouch, { passive: false });
      row.addEventListener('touchend', holdUp);
      row.addEventListener('touchcancel', holdUp);
    }
  });
  document.addEventListener('pointermove', (e) => {
    if (hold && Math.hypot(e.clientX - hold.x, e.clientY - hold.y) > HOLD_SLOP) holdEnd();
    if (drag) dragTo(e.clientX, e.clientY); // 마우스 · 그 줄이 문서에 남아 있을 때의 손가락
  });
  document.addEventListener('pointerup', holdUp);
  document.addEventListener('pointercancel', holdUp);
  // 브라우저가 길게 누름을 먼저 알릴 때 (안드로이드): 그때 들어간다 · 그 손가락의 누름 메뉴는 띄우지 않는다 (Windows 의 터치는 손을 뗄 때 온다)
  document.addEventListener('contextmenu', (e) => {
    if (!hold && !ui.held) return;
    e.preventDefault();
    if (hold) holdFire();
  });
}
