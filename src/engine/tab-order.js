'use strict';
/* 탭 자리 (SPEC 14.16 · 사용자 요청 2026-12-30 「터미널 탭 위치도 네가 직접 잡아줄 수 있지 않아?」): 떠 있는 터미널 탭을 슬롯 순서대로 옮긴다
 * - 언제: 순서를 바꿨을 때 · 데몬이 탭을 새로 열었을 때 (WT 는 새 탭을 맨 끝에 붙인다) · 「탭 정렬」을 눌렀을 때 — want() 한 번에 한 번
 *   사용자가 터미널에서 끌어 옮긴 탭은 그대로 둔다 (스스로 되돌리지 않는다 — 그래서 점검마다 견주지 않는다)
 * - 옮기는 것은 도우미가 한다 (win/focus.js arrange → bin/tab-order.cs · 입력 없음) — 옮기는 동안(한 칸 0.1초) 터미널이 앞으로 나와서 손이 멎었을 때만 (busy 면 다시 묻는다)
 * - 새 탭은 뜨고 이름이 정해질 때까지 못 찾을 수 있다 → 1분까지 다시 본다 · 그래도 없으면 그 탭은 둔다 (탭 이름을 손으로 바꿈 · 다른 터미널)
 * - 못 하는 PC (탭 메뉴에 「탭 이동」이 없는 옛 버전 · 다른 언어)는 로그 한 줄로 끝낸다 — 경고가 아니다 (탭 자리는 급한 일이 아니다) */
const SETTLE_MS = 60_000; // 새 탭이 자리 잡기를 기다리는 시간 · 이만큼은 1초마다 묻고 그 뒤에는 점검 때마다
const RETRY_MS = 1000;
const MAX_FAILS = 3;

class TabOrder {
  /** m: 감시(monitor) — cfg · slots · snap · lastBySlot · launchedAt · cutover · recreate · events · now
   *  arrange: (items) => Promise (win/focus.js FocusServer.arrange · 데몬만 넘긴다 — 없으면 기능 꺼짐) */
  constructor(m, arrange = null) {
    this.m = m;
    this.arrange = arrange;
    this.job = null; // { at, moves, fails }
    this.running = false;
    this.timer = null;
  }

  get on() {
    return !!this.arrange && !this.m.cfg.dryRun;
  }

  /** 맞춰 달라고 한다 (바로 한 번 해 본다) */
  want() {
    if (!this.on) return false;
    this.job = { at: this.m.now(), moves: this.job ? this.job.moves : 0, fails: 0 };
    this.soon(0);
    return true;
  }

  soon(ms = RETRY_MS) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.run().catch(() => {}), ms);
    if (this.timer.unref) this.timer.unref();
  }

  /** 점검마다 (monitor.js): 남은 일이 있으면 — 기다리지 않는다 */
  tick() {
    if (this.job && !this.running) this.run().catch(() => {});
  }

  async run() {
    const { m, job } = this;
    if (!job || this.running || !m.snap) return;
    const fresh = m.now() - job.at < SETTLE_MS;
    const again = () => {
      if (fresh) this.soon();
    }; // 오래된 것은 점검이 부른다
    // 탭을 열고 · 닫는 중이면 그 뒤에
    if (m.launchedAt.size || m.recreate.view().running || m.cutover.view().running) return again();
    const tabs = new Set(m.snap.slots.filter((v) => v.tab).map((v) => v.id));
    const items = m.slots.filter((s) => tabs.has(s.id)).map((s) => ({ title: s.title, name: ((m.lastBySlot && m.lastBySlot.get(s.id)) || {}).name || null }));
    if (items.length < 2) return void (this.job = null);
    this.running = true;
    let r = null;
    try {
      r = await this.arrange(items);
    } catch {
      r = null;
    } finally {
      this.running = false;
    }
    const { result = 'error', moves = 0, missing = 0, why = '' } = r || {};
    job.moves += moves;
    if (this.job !== job) {
      this.job.moves = job.moves; // 그새 또 바꿨다 — 새 순서로 다시
      return this.soon(0);
    }
    if (result === 'busy') return again();
    if (result === 'more') return this.soon();
    if (result === 'ok') {
      if (missing && fresh) return this.soon(3 * RETRY_MS);
      return this.done(job.moves ? { action: '탭 정렬', text: `${job.moves}칸` } : null);
    }
    job.fails += 1;
    if (result === 'nomenu' || job.fails >= MAX_FAILS) return this.done({ action: '탭 정렬 안 됨', text: result === 'nomenu' ? '탭 메뉴에 「탭 이동」 없음' : why || '도우미 응답 없음' });
    return this.soon(5 * RETRY_MS);
  }

  done(ev) {
    this.job = null;
    if (ev) this.m.events.append({ kind: 'settings', ...ev });
  }
}

module.exports = { TabOrder, SETTLE_MS };
