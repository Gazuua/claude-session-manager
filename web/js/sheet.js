/* 아래 시트를 끌어내려 닫기 (폰 · 디자인 v4 · 원본: hyper_hq parts/Pane.tsx useSheetDrag — 머리를 90px)
 * - 시트 · 편집 창 · 작은 팝업의 손잡이와 머리에서만 시작한다 (몸은 제 스크롤 · 단추 · 스위치 · 입력 칸은 제 일)
 * - 손가락을 따라 내려오고 · 90px 를 넘기거나 빠르게 튕기면 닫는다 (바깥을 누른 것과 같다) · 아니면 제자리로
 * - 끄는 동안 frame.js 는 시트를 갈아 끼우지 않는다 (ui.touchAt) · 확인 창(.modal)은 가운데라 해당 없음 */
import { ui, isPhone } from './state.js';

const CLOSE_PX = 90;
const FLICK = 0.6; // px/ms
const MIN_FLICK_PX = 24;
const HEADS = '.grab, .ds-h, .sheet-h, .edm-h, .pop-h';
const OWN = 'button, a, label, input, select, textarea';

/** 끌기를 시작할 수 있는 곳이면 그 창 (아니면 null) */
export function dragBox(target) {
  if (!target || !target.closest || target.closest(OWN) || !target.closest(HEADS)) return null;
  return target.closest('.sheet, .edm, .pop');
}
/** 놓았을 때 닫을까: 충분히 내렸거나 빠르게 튕겼다 */
export const letsGo = (dy, ms) => dy >= CLOSE_PX || (dy >= MIN_FLICK_PX && dy / Math.max(1, ms) >= FLICK);

export function bindSheet(dismiss) {
  let d = null; // { box, y, t, dy }
  /** 끌던 창을 제자리로 */
  const back = (box) => {
    box.style.transition = 'transform 0.18s ease-out';
    box.style.transform = '';
  };
  document.addEventListener(
    'touchstart',
    (e) => {
      if (d && d.dy) back(d.box); // 끄는 중에 둘째 손가락이 닿으면 거둔다 — 그대로 두면 창이 내려온 채 남아 바닥의 단추가 화면 밖이다 (2026-12-23 리뷰)
      d = null;
      if (!isPhone() || !ui.layer || ui.layer.busy || e.touches.length !== 1) return;
      const box = dragBox(e.target);
      if (box) d = { box, y: e.touches[0].clientY, t: Date.now(), dy: 0 };
    },
    { passive: true },
  );
  document.addEventListener(
    'touchmove',
    (e) => {
      if (!d) return;
      d.dy = Math.max(0, e.touches[0].clientY - d.y);
      if (e.cancelable) e.preventDefault(); // 뒤의 본문이 같이 굴러가지 않게
      d.box.style.transition = 'none';
      d.box.style.transform = d.dy ? `translateY(${d.dy}px)` : '';
    },
    { passive: false },
  );
  const end = (e) => {
    const was = d;
    d = null;
    if (!was || !was.dy) return;
    if (e.type === 'touchend' && letsGo(was.dy, Date.now() - was.t)) {
      dismiss();
      return;
    }
    back(was.box);
  };
  document.addEventListener('touchend', end, { passive: true });
  document.addEventListener('touchcancel', end, { passive: true });
}
