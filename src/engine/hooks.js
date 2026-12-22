'use strict';
/* 압축 중 알기 (SPEC 8.4 · 사용자 요청 2026-12-06 「직접 친 /compact 가 압축 중이 아니라 작업 중으로 뜬다」)
 * 데몬이 시키지 않은 압축 — 탭에서 친 /compact · 폰(Remote Control)에서 넣은 것 · 자동 압축 — 은 끝날 때까지 기록에도 세션 목록에도 흔적이 없다 (FINDINGS 10.72)
 * → Claude Code 의 훅(PreCompact)으로 안다: 세션 폴더의 설정에 훅 하나를 넣어 두면 압축이 시작될 때 bin/hook.js 가 데몬에 알린다 (/internal/hook)
 * - 넣기: 데몬이 뜬 뒤 첫 점검 · 그 뒤 1분마다 · 슬롯이 바뀌면 바로 — 관리 폴더마다 (떠 있는 세션도 설정 파일이 바뀌면 바로 읽는다) · 뺀 폴더에서는 지운다
 *     설정 compactHook: false 면 넣어 둔 것을 지운다 · 폴더가 없으면 만들지 않는다 · dry-run 이면 손대지 않는다
 *     git 이 그 설정 파일을 무시하지 않는 폴더에는 넣지 않는다 (훅에는 이 PC 의 경로가 들어 있다 — 커밋에 섞이지 않게 · 있던 것도 지운다)
 *     옛 Claude Code(2.1.335 앞 — 이 훅 형식을 확인하지 못한 버전)로 떠 있는 세션의 폴더에도 넣지 않는다 (새 버전으로 다시 뜨면 넣는다)
 * - 알림을 받으면 그 슬롯에 적어 둔다 (state.slots[id].compactNow) → 화면의 「압축 중」 (views.js compacting)
 * - 끝: 기록의 압축 줄 (성공 · 압축할 것 없음 · 실패 — records.js 가 ended 를 부른다) · 세션이 쉼 (탭에서 취소) · 그 뒤로 상태가 또 바뀜 · 다른 대화 · 기한
 * 시킨 압축(지금 압축 · 전환 전 압축 — compactWatch)과는 따로다: 이것은 화면에 보이는 것만 정한다 */
const fs = require('node:fs');
const path = require('node:path');
const { ensureHook, hookEntry } = require('../claude/local-settings.js');
const { gitIgnores, failText } = require('../lib/git.js');
const { cmpVer } = require('../claude/releases.js');
const { slotPath } = require('../slots.js');
const { slotState } = require('./state.js');

const EVERY_MS = 60_000; // 넣어 둔 훅이 그대로인지 다시 보는 주기
const IGNORE_KEEP_MS = 10 * 60_000; // git 이 무시하는지 물은 답을 믿는 시간
const WARN_AFTER = 3; // 이만큼 이어서 못 맞추면 경고 (git 이 한 번 늦는 것은 다음 바퀴면 된다 · git.js 와 같다)
const MAX_MS = 20 * 60_000; // 알림만 받고 끝을 못 본 압축을 거두는 기한 (큰 문맥의 압축도 몇 분이다)
const END_SLACK_MS = 5000; // 기록의 끝 줄이 알림보다 조금 이른 시각일 수 있다 (압축할 것 없음 — 훅과 거의 같은 때)
const LOCAL = '.claude/settings.local.json';
const MIN_VERSION = '2.1.335'; // 이 훅 형식(실행 형식 args · async · PreCompact)을 실행 파일에서 확인한 가장 옛 버전 (FINDINGS 10.72)

class HookWatch {
  /** m: 감시(monitor) — cfg · slots · state · events · now · warnOnce · clearWarns · kick · lastBySlot
   *  ignores · script · node: 시험이 바꿔 끼운다 (git 에 묻기 · 훅 스크립트 · 그것을 돌릴 node) */
  constructor(m, { ignores = gitIgnores, script = path.join(__dirname, '..', '..', 'bin', 'hook.js'), node = process.execPath } = {}) {
    this.m = m;
    this.ignores = ignores;
    this.script = script;
    this.node = node;
    this.ignored = new Map(); // 폴더 → { at, ok } (git 이 설정 파일을 무시하나)
    this.fails = new Map(); // 슬롯 → 이어서 못 맞춘 바퀴 수
    this.running = null; // 도는 중인 한 바퀴 (Promise)
    this.lastRound = 0;
    this.lastDirs = null; // 지난 바퀴의 폴더들 (바뀌면 바로 다시)
  }

  get on() {
    return this.m.cfg.compactHook !== false;
  }

  entry() {
    return hookEntry({ node: this.node, script: this.script, port: this.m.cfg.port, dataDir: this.m.cfg.dataDir });
  }

  /** 점검마다: 1분이 지났거나 슬롯이 바뀌었으면 한 바퀴 (기다리지 않는다 — git 에 묻는 것이 낀다) */
  tick(t) {
    if (this.m.cfg.dryRun || this.running) return null;
    const dirs = this.m.slots.map((s) => s.dir).join('\n');
    if (t - this.lastRound < EVERY_MS && dirs === this.lastDirs) return null;
    this.lastRound = t;
    this.lastDirs = dirs;
    this.running = this.round(t).finally(() => {
      this.running = null;
    });
    return this.running;
  }

  async round(t) {
    let put = 0;
    for (const slot of [...this.m.slots]) put += await this.ensure(slot, t);
    this.m.clearWarns('hook:', EVERY_MS * 2);
    if (put) this.m.events.append({ kind: 'system', action: '압축 훅', text: `${this.on ? '넣음' : '뺌'} ${put}` });
  }

  /** 슬롯 하나의 폴더를 맞춘다 → 고친 수 (0 · 1) */
  async ensure(slot, t) {
    const m = this.m;
    const dir = slotPath(m.cfg, slot);
    if (!fs.existsSync(dir)) return 0;
    let entry = this.on ? this.entry() : null;
    const ent = m.lastBySlot ? m.lastBySlot.get(slot.id) : null;
    if (entry && ent && typeof ent.version === 'string' && cmpVer(ent.version, MIN_VERSION) < 0) entry = null; // 옛 버전으로 떠 있다
    try {
      if (entry && !(await this.safe(dir, t))) {
        entry = null;
        m.warnOnce(`hook:git:${slot.id}`, { kind: 'system', action: '압축 훅 안 넣음', slot: slot.id, text: 'git 이 설정 파일을 무시하지 않음' });
      }
      const { changed } = ensureHook(dir, entry);
      this.fails.delete(slot.id);
      return changed ? 1 : 0;
    } catch (e) {
      if (!this.on) return 0; // 꺼 둔 데몬: 지울 것을 못 읽어도 알리지 않는다 (넣은 적이 없으면 할 일이 없다)
      const n = (this.fails.get(slot.id) || 0) + 1;
      this.fails.set(slot.id, n);
      const why = failText(e); // 명령줄(폴더 경로)은 적지 않는다
      if (n >= WARN_AFTER || e.code === 'BAD_LOCAL') m.warnOnce(`hook:${slot.id}:${why}`, { kind: 'system', action: '압축 훅 실패', slot: slot.id, text: why });
      return 0;
    }
  }

  /** git 이 그 폴더의 설정 파일을 무시하나 (저장소가 아니어도 된다) — 10분 동안 기억한다 */
  async safe(dir, t) {
    const had = this.ignored.get(dir);
    if (had && t - had.at < IGNORE_KEEP_MS) return had.ok;
    const ok = await this.ignores(dir, LOCAL);
    this.ignored.set(dir, { at: t, ok });
    return ok;
  }

  /** 뺀 슬롯: 그 폴더에 넣어 둔 훅을 지운다 (못 지워도 빼기는 그대로) */
  forget(slot) {
    try {
      const dir = slotPath(this.m.cfg, slot);
      if (!this.m.cfg.dryRun && fs.existsSync(dir)) ensureHook(dir, null);
    } catch {
      // 다음에 그 폴더를 다시 넣으면 맞춘다
    }
  }

  /** 훅의 알림 (bin/hook.js → /internal/hook): 그 세션이 압축을 시작했다 → 그 슬롯에 적고 바로 점검 · 관리하는 세션이 아니면 버린다 */
  onHook(b) {
    const m = this.m;
    if (!b || b.event !== 'PreCompact' || typeof b.sessionId !== 'string' || !b.sessionId) return { ok: false };
    for (const [id, ent] of m.lastBySlot || []) {
      if (!ent || ent.sessionId !== b.sessionId) continue;
      slotState(m.state, id).compactNow = { sid: b.sessionId, since: m.now(), trigger: b.trigger === 'auto' ? 'auto' : 'manual' };
      m.kick();
      return { ok: true };
    }
    return { ok: false };
  }

  /** 기록에 압축의 끝이 보였다 (성공 · 압축할 것 없음 · 실패 · records.js) */
  ended(slotId, r) {
    const st = this.m.state.slots[slotId];
    if (st && st.compactNow && r.t > st.compactNow.since - END_SLACK_MS) st.compactNow = null;
  }

  /** 알림 뒤에 응답 줄이 붙었다 = 지금 압축하는 중이 아니다: Claude Code 는 문맥이 기준에 가까워지면 일하는 뒤에서 요약을 미리 만들며 같은 훅을 부른다
   *  (안 거두면 일하는 내내 「압축 중」이고 그동안 압축 · 작업 명령이 막혔다 · 2026-12-22 리뷰) — 멈추고 하는 압축 동안에는 응답 줄이 붙지 않는다 */
  answered(slotId, r) {
    const st = this.m.state.slots[slotId];
    if (st && st.compactNow && r.t > st.compactNow.since) st.compactNow = null;
  }

  /** 점검마다: 끝난 압축을 거둔다 — 세션이 쉰다 (취소 · 기록의 끝 줄보다 먼저 보일 수 있다) · 알림 뒤로 상태가 또 바뀌었다 (취소하고 바로 다음 일) · 다른 대화 · 꺼짐 · 기한
   *  알림보다 먼저 시작한 점검은 판단하지 않는다 — 그 점검이 읽은 세션 목록은 압축 전 것이다 (쉬는 것으로 읽혀 바로 거두게 된다)
   *  @param bySlot 슬롯 → 세션 목록 항목 (이번 점검) · t 이 점검이 시작한 때 */
  watch(bySlot, t) {
    for (const [id, st] of Object.entries(this.m.state.slots)) {
      const c = st && st.compactNow;
      if (!c || t <= c.since) continue;
      const ent = bySlot.get(id);
      if (!ent || ent.sessionId !== c.sid || ent.status !== 'busy' || ent.statusRaw === 'shell' || (ent.statusUpdatedAt || 0) > c.since || t - c.since > MAX_MS) st.compactNow = null;
    }
  }
}

module.exports = { HookWatch };
