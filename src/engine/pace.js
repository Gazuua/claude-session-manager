'use strict';
/* 점검 당기기 (SPEC 5 · 8): 정해 둔 주기(tickSec)를 기다리지 않고 점검을 한 번 더 돌린다
 * 명령이 실제 동작이 되기까지를 짧게 (사용자 요청 2026-11-29 · 전에는 다음 점검까지 최대 15초를 기다렸다 · FINDINGS 10.53)
 * - kick: 지금 — 사용자 동작 · 래퍼가 알림(claude 뜸 · 끝남) · 세션 목록 폴더가 바뀜
 *         돌고 있는 점검이 있으면 그것이 끝난 뒤에 한 번 더 돈다 (그 점검은 이 요청을 못 봤을 수 있다) · 몰려 와도 한 번
 * - wake: ms 뒤에 — 재시작기가 기다리는 때 (간격이 참 · 쉰 지 idleDebounceSec 가 참) · 더 이른 예약이 있으면 그대로 둔다 */
class Pacer {
  /** tick: 점검 한 번 (Promise) · ticking: 돌고 있는 점검 (Promise | null) · soon · later · clear · now: 시험은 가짜 */
  constructor({ tick, ticking, soon = setImmediate, later = setTimeout, clear = clearTimeout, now = Date.now }) {
    this.tick = tick;
    this.ticking = ticking;
    this.soon = soon;
    this.later = later;
    this.clear = clear;
    this.now = now;
    this.pending = false; // 당긴 점검이 아직 안 돌았다
    this.timer = null; // 예약한 깨우기
    this.at = 0; // 그 시각
  }

  kick() {
    if (this.pending) return;
    this.pending = true;
    this.soon(async () => {
      const cur = this.ticking();
      if (cur) await cur.catch(() => {});
      this.pending = false;
      this.tick().catch(() => {});
    });
  }

  wake(ms) {
    const wait = Math.max(0, Math.ceil(ms));
    const at = this.now() + wait;
    if (this.timer && this.at <= at) return;
    if (this.timer) this.clear(this.timer);
    this.at = at;
    this.timer = this.later(() => {
      this.timer = null;
      this.kick();
    }, wait);
    if (this.timer && typeof this.timer.unref === 'function') this.timer.unref(); // 데몬이 끝나는 것을 붙잡지 않는다
  }

  stop() {
    if (this.timer) this.clear(this.timer);
    this.timer = null;
  }
}

module.exports = { Pacer };
