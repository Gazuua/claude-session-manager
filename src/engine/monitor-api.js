'use strict';
/* 감시의 「밖에서 부르는 것」 (server/api.js · daemon.js): 대부분은 기능 모듈로 넘기기만 한다
 * Monitor 가 이 클래스를 이어받는다 — 부르는 쪽은 monitor.<이름> 그대로 · 일은 기능 모듈이 한다
 * 모드 · 알림 · 자동 전환 값은 API 가 그 모듈을 바로 부른다 (monitor.mode · monitor.notify · monitor.state)
 * monitor.js 에서 나눔 (파일 하나 500줄 · 2026-12-02) */
const { RESUME_ON_RESTART, RESUME_LABEL, resumeOnRestart } = require('./state.js');
const { cutsNow } = require('./slot-actions.js');

class MonitorApi {
  // 래퍼 (SPEC 10)
  plan(q) {
    return this.wrappers.plan(q);
  }
  report(r) {
    return this.wrappers.report(r);
  }
  // Claude Code 훅의 알림 (bin/hook.js · SPEC 8.4)
  onHook(b) {
    return this.hooks.onHook(b);
  }

  // 슬롯 (SPEC 6.5 · 8 · 11 · 12)
  launchMissing(reason) {
    return this.actions.launchMissing(reason);
  }
  /** 그 세션에 「지금」 적용하면 하던 일이 끊기나 — 지금을 다시 보고 (server/api.js) */
  async wouldCut(id) {
    await this.look();
    return cutsNow(this.viewById(id));
  }
  updateSlotSettings(id, o) {
    return this.actions.updateSettings(id, o);
  }
  updateAllSettings(o) {
    return this.actions.updateAllSettings(o);
  }
  requestRestart(id, o) {
    return this.actions.requestRestart(id, o);
  }
  restartAll(o) {
    return this.actions.restartAll(o);
  }
  removeSlot(id, o) {
    return this.actions.remove(id, o);
  }
  // 켜기 · 끄기 (SPEC 12.4 · slot-power.js)
  slotOn(id, o) {
    return this.power.on(id, o);
  }
  slotOff(id, o) {
    return this.power.off(id, o);
  }
  slotsOn(o) {
    return this.power.onAll(o);
  }
  slotsOff(o) {
    return this.power.offAll(o);
  }
  setGroup(o) {
    return this.actions.setGroup(o);
  }
  addSlot(o) {
    return this.actions.add(o);
  }
  reorderSlots(order) {
    return this.actions.reorder(order);
  }
  /** 「탭 정렬」 (SPEC 14.16): 떠 있는 탭을 슬롯 순서대로 — 손이 멎으면 옮긴다 */
  arrangeTabs() {
    return this.tabOrder.want() ? { ok: true } : { ok: false, status: 409, error: 'arrange' };
  }
  hasConversation(dir) {
    return this.actions.hasConversation(dir);
  }
  /** 그 슬롯의 탭으로 (SPEC 14.7 · PC 트레이의 알림 · 메뉴 · 화면의 「열기」) → { ok, result: ok · notfound · notab · error } */
  async focusSlot(id) {
    const slot = this.slots.find((s) => s.id === id);
    if (!slot) return { ok: false, status: 404, error: 'slot' };
    const v = this.viewById(id);
    if (!v || !v.tab) return { ok: true, result: 'notab' };
    const ent = this.lastBySlot && this.lastBySlot.get(id); // 세션 이름 — claude 가 쓴 탭 제목에서 찾는다 (win/focus.js)
    return { ok: true, result: await this.focusFn(this.cfg, slot.title, { name: (ent && ent.name) || null }) };
  }
  /** 트레이 메뉴의 세션 목록: 이름 · 상태 · 탭이 있는지만 */
  traySlots() {
    const views = (this.snap && this.snap.slots) || [];
    return views.map((v) => ({ id: v.id, title: v.title, status: v.status, tab: !!v.tab, parked: !!v.parked, stall: !!v.stall }));
  }

  // 기존 탭 교체 (SPEC 11)
  scheduleCutover() {
    return this.cutover.schedule();
  }
  cancelCutover() {
    return this.cutover.cancel();
  }

  // 탭 다시 만들기 (SPEC 11.1)
  scheduleRecreate() {
    return this.recreate.schedule();
  }
  cancelRecreate() {
    return this.recreate.cancel();
  }

  // 백그라운드 셸 · 작업 명령 (SPEC 18 · 18.1)
  killShell(id, o) {
    return this.shells.kill(id, o);
  }
  sendCommand(id, cmd, o) {
    return this.commands.send(id, cmd, o);
  }
  sendCard(id, n) {
    return this.commands.sendCard(id, n);
  }
  sendCommandAll(cmd, o) {
    return this.commands.sendAll(cmd, o);
  }

  // Claude Code 업데이트 · 로그인 (SPEC 14.2): 설정 화면의 확인 단추 하나가 둘 다 본다
  async checkUpdates() {
    const [u] = await Promise.all([this.updates.check(), this.login.check()]);
    return u;
  }
  installUpdate() {
    return this.updates.install();
  }
  startUpdate() {
    return this.updates.start();
  }
  restartOutdated() {
    return this.updates.restartOutdated();
  }

  // 데몬 설정
  setResumeOnBoot(on) {
    if (this.state.resumePromptOnBoot === !!on) return { ok: true, changed: false };
    this.state.resumePromptOnBoot = !!on;
    this.events.append({ kind: 'settings', action: on ? '재부팅 후 이어서 진행 켬' : '재부팅 후 이어서 진행 끔' });
    this.save();
    this.syncSnapFlags();
    return { ok: true, changed: true };
  }
  /** 이어서 진행 (SPEC 9): all = 모두 · cut = 끊긴 세션만 · none = 없음 — 다음에 다시 띄울 때부터 */
  setResumeOnRestart(v) {
    if (!RESUME_ON_RESTART.includes(v)) return { ok: false, status: 400, error: 'resumeOnRestart' };
    if (resumeOnRestart(this.state) === v) return { ok: true, changed: false };
    this.state.resumeOnRestart = v;
    this.events.append({ kind: 'settings', action: '이어서 진행', text: RESUME_LABEL[v] });
    this.save();
    this.syncSnapFlags();
    return { ok: true, changed: true };
  }
}

module.exports = { MonitorApi };
