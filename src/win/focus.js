'use strict';
/* 터미널 탭: 그 세션의 탭으로 가기 (SPEC 14.7 · 사용자 승인 2026-11-28) · 탭을 슬롯 순서대로 옮기기 (SPEC 14.16) — 하는 것은 도우미다 (win/helper.js → win/native/tabs.js)
 * - 부르는 곳: PC 트레이(내부 API) · 이 PC 의 브라우저에서 누른 「열기」(POST /api/slots/:id/focus) — 둘 다 사용자가 방금 누른 것이다 · 옮기기는 engine/tab-order.js
 *   앞으로 가져오기: 트레이는 눌린 직후 허락해 둔다 (AllowSetForegroundWindow) · 브라우저는 그럴 수 없지만 허락 없이도 된다 (FINDINGS 10.81)
 * - 탭 찾기: 제목 = 슬롯 이름 (claude 가 꺼져 있을 때 · tabTitle: slot) → 없으면 「상태 표시 + 세션 이름」 (Claude Code 가 쓴 제목 · ✳ · ◐◑)
 * - 입력은 보내지 않는다 · dry-run 에서도 탭으로 간다 (바꾸는 것이 없다 · 연습 데몬으로 시험) */
const TITLE_RE = /^[A-Za-z0-9_-]{1,40}$/;
const ARRANGE_MS = 10_000; // 탭 옮기기: 한 번에 1.5초쯤 + 메뉴를 기다리는 시간

/** 탭 제목에서 찾을 세션 이름: 한 줄 · 120자까지 · 아니면 쓰지 않는다 */
const cleanName = (name) => (typeof name === 'string' && name.trim() && name.length <= 120 && !/[\u0000-\u001f\u007f]/.test(name) ? name.trim() : null);

/** @returns {Promise<'ok'|'notfound'|'error'>} error = 도우미가 못 했다 */
async function focusTab(title, { name = null, helper = null } = {}) {
  if (!helper || !TITLE_RE.test(String(title))) return 'error';
  const r = await helper.ask('focus', { title, name: cleanName(name) });
  return r === 'ok' || r === 'notfound' ? r : 'error';
}

/** 탭을 이 순서로: items = [{ title, name }] 슬롯 순서대로 · idleMs = 키보드 · 마우스가 멎은 지
 *  → { result: ok · more(하다 멈춤 — 다시 부른다) · busy(손을 쓰는 중 · 전체 화면) · nomenu(탭 메뉴를 못 찾음) · error, moves, missing, why? } */
async function arrangeTabs(items, { helper, idleMs = 2000 }) {
  const bad = (why) => ({ result: 'error', moves: 0, missing: 0, why });
  if (!items.length || !items.every((x) => TITLE_RE.test(String(x.title)))) return bad('이름');
  const r = await helper.ask('arrange', { items: items.map((x) => ({ title: x.title, name: cleanName(x.name) })), idleMs }, ARRANGE_MS);
  return r && ['ok', 'more', 'busy', 'nomenu'].includes(r.result) ? r : bad(helper.lastError || helper.why);
}

module.exports = { focusTab, arrangeTabs };
