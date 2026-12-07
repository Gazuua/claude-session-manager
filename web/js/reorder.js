/* 순서 끌기 (SPEC 12.6 · hyper_hq 편집 모드 그대로 — 원본: hyper_hq apps/mobile/src/navDrag.ts · More.tsx · main 0298bbde)
 * - PC 는 줄 전체를 마우스로 끌고 · 폰(터치 · 펜)은 줄 오른쪽 손잡이(⠿)만 끈다 — 손잡이 밖은 그냥 스크롤
 * - 끄는 줄은 손가락을 따라가고(펜 색 테두리) · 다른 줄은 비켜나고 · 놓일 자리는 --pen-soft 칸 · 화면 끝에서 자동 스크롤
 * - 줄 위치는 끌기 시작할 때 한 번 잰다 · 놓으면 onDrop(from, to) — 저장은 부른 쪽(actions-slots.js)
 * - 손잡이에서 ↑ · ↓ 키로도 한 칸씩 (끌 수 없는 키보드 · 화면 읽기) */
import { ui } from './state.js';

const EDGE = 48; // 화면 끝에서 이만큼 안이면 자동 스크롤
const at = (a, i) => a[i] ?? 0;

/** 끄는 줄의 위쪽을 목록 안(첫 줄 ~ 마지막 줄)으로 가둠 */
export function clampTop(s, from, top) {
  const last = s.tops.length - 1;
  const max = at(s.tops, last) + at(s.heights, last) - at(s.heights, from);
  return Math.min(max, Math.max(at(s.tops, 0), top));
}

/** 놓일 자리: 끄는 줄의 아래 끝(위로 끌면 위 끝)이 이웃 줄 가운데를 넘으면 그 자리 — 반 줄만 끌어도 바뀜 */
export function dropIndex(s, from, top) {
  const mid = (i) => at(s.tops, i) + at(s.heights, i) / 2;
  const bottom = top + at(s.heights, from);
  let to = from;
  for (let i = from + 1; i < s.tops.length; i++) if (bottom > mid(i)) to = i;
  for (let i = from - 1; i >= 0; i--) if (top < mid(i)) to = i;
  return to;
}

/** 줄 i 가 비켜날 거리 (끄는 줄 자신은 0 — 손가락을 따라감) */
export function shiftOf(s, from, to, i) {
  const h = at(s.heights, from);
  if (to > from && i > from && i <= to) return -h;
  if (to < from && i >= to && i < from) return h;
  return 0;
}

/** 놓일 자리(빈칸)의 위쪽 */
export function slotTop(s, from, to) {
  return to > from ? at(s.tops, to) + at(s.heights, to) - at(s.heights, from) : at(s.tops, to);
}

/** from 줄을 to 자리로 */
export function moveAt(list, from, to) {
  const out = [...list];
  const [x] = out.splice(from, 1);
  if (x !== undefined) out.splice(to, 0, x);
  return out;
}

/** 이 누름이 끌기의 시작인가 — 편집 모드 · 왼쪽 단추 · 마우스는 줄 어디든(단추 빼고) · 터치 · 펜은 손잡이만 */
export function dragTarget(e) {
  if (!ui.ordering || e.button !== 0) return null;
  const row = e.target.closest && e.target.closest('.nv-list .nv-row');
  if (!row) return null;
  const handle = e.target.closest('.nv-hd');
  if (e.pointerType === 'mouse' ? !handle && e.target.closest('button, a, input, select') : !handle) return null;
  return row;
}

/** 끌기 시작 (pointerdown) — 놓을 때까지 이 함수가 이벤트를 받는다 */
export function startDrag(e, row, onDrop) {
  const list = row.closest('.nv-list');
  const rows = [...list.querySelectorAll('.nv-row')];
  const from = rows.indexOf(row);
  if (from < 0 || rows.length < 2) return;
  e.preventDefault();
  const el = e.target.closest('.nv-hd') || row;
  try {
    el.setPointerCapture(e.pointerId); // 손가락이 손잡이 밖으로 나가도 계속 받음
  } catch {
    // 이미 끝난 누름
  }
  const lt = list.getBoundingClientRect().top;
  const rects = rows.map((r) => r.getBoundingClientRect());
  const s = { tops: rects.map((r) => r.top - lt), heights: rects.map((r) => r.height) };
  const d = { from, to: from, top: s.tops[from], grab: e.clientY - lt - s.tops[from], s, y: e.clientY };
  const over = document.createElement('div');
  over.className = 'nv-over';
  list.append(over);
  list.classList.add('nv-on');
  row.classList.add('nv-drag');
  ui.focusGrip = null;
  ui.dragging = true; // 끄는 동안은 새로 읽어도 본문을 다시 그리지 않는다 (frame.js)

  // 잰 값은 보이는 px (getBoundingClientRect · clientY) · style 에 넣는 값은 배율 전 px — PC 배율(zoom.js)이면 나눈다
  const k = list.currentCSSZoom || 1;
  const paint = () => {
    rows.forEach((r, i) => {
      r.style.transform = `translateY(${(i === d.from ? d.top - s.tops[i] : shiftOf(s, d.from, d.to, i)) / k}px)`;
    });
    over.style.top = `${slotTop(s, d.from, d.to) / k}px`;
    over.style.height = `${s.heights[d.from] / k}px`;
  };
  const follow = () => {
    d.top = clampTop(s, d.from, d.y - list.getBoundingClientRect().top - d.grab);
    d.to = dropIndex(s, d.from, d.top);
    paint();
  };
  // 손가락이 화면 위 · 아래 끝에 있으면 자동 스크롤 (폰은 본문 · PC 는 창)
  const body = list.closest('.ph-body');
  let raf = 0;
  const tick = () => {
    const top = body ? body.getBoundingClientRect().top : 0;
    const bottom = body ? body.getBoundingClientRect().bottom : window.innerHeight;
    const o = d.y < top + EDGE ? d.y - (top + EDGE) : d.y > bottom - EDGE ? d.y - (bottom - EDGE) : 0;
    if (o) {
      const step = Math.max(-14, Math.min(14, Math.round(o / 4) || Math.sign(o)));
      const was = body ? body.scrollTop : window.scrollY;
      if (body) body.scrollTop += step;
      else window.scrollBy(0, step);
      if ((body ? body.scrollTop : window.scrollY) !== was) follow();
    }
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);

  const move = (ev) => {
    if (ev.pointerId !== e.pointerId) return;
    d.y = ev.clientY;
    follow();
  };
  const end = (ev) => {
    if (ev.pointerId !== e.pointerId) return;
    cancelAnimationFrame(raf);
    el.removeEventListener('pointermove', move);
    el.removeEventListener('pointerup', end);
    el.removeEventListener('pointercancel', end);
    over.remove();
    list.classList.remove('nv-on');
    row.classList.remove('nv-drag');
    for (const r of rows) r.style.transform = '';
    ui.dragging = false;
    if (ev.type === 'pointerup' && d.to !== d.from) onDrop(d.from, d.to);
  };
  el.addEventListener('pointermove', move);
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
  paint();
}
