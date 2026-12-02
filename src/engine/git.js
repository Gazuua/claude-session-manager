'use strict';
/* 세션 폴더의 git 상태 (SPEC 14.11 · 사용자 승인 2026-11-28) — 어디에 일이 남았는지 한눈에
 * - 1분에 한 번 · 슬롯을 하나씩 차례로 (겹쳐 돌지 않는다 · 점검을 기다리게 하지 않는다)
 * - 읽기만: lib/git.js (인덱스 잠금을 잡지 않는다 · 저장소 설정의 프로그램을 띄우지 않는다)
 * - 저장소가 아니면 null (화면에 안 보임) · 못 읽으면 전 값을 그대로 두고 경고 한 번
 * - 오늘 만든 커밋 수도 같이 (reflog · 오늘 한 일 SPEC 14.13)
 * - 설정 gitStatus: false 면 하지 않는다 */
const fs = require('node:fs');
const { gitStatus, gitTodayCommits } = require('../lib/git.js');
const { slotPath } = require('../slots.js');
const { dayStart } = require('../lib/schedule.js');

const EVERY_MS = 60_000;

class GitWatch {
  /** m: 감시(monitor) — cfg · slots · now · warnOnce · clearWarns
   *  status · commits: 시험이 바꿔 끼운다 (lib/git.js gitStatus · gitTodayCommits 와 같은 모양) */
  constructor(m, { status = gitStatus, commits = gitTodayCommits } = {}) {
    this.m = m;
    this.status = status;
    this.commits = commits;
    this.vals = new Map(); // slot id → { at, git }
    this.running = null; // 도는 중인 한 바퀴 (Promise)
    this.lastRound = 0;
  }

  get on() {
    return this.m.cfg.gitStatus !== false;
  }

  /** 점검마다: 한 바퀴가 끝났고 1분이 지났으면 다음 바퀴 (기다리지 않는다) */
  tick(t) {
    if (!this.on || this.running || t - this.lastRound < EVERY_MS) return null;
    this.lastRound = t;
    this.running = this.round().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  async round() {
    const slots = [...this.m.slots];
    const ids = new Set(slots.map((s) => s.id));
    for (const id of [...this.vals.keys()]) if (!ids.has(id)) this.vals.delete(id); // 뺀 슬롯
    const since = dayStart(this.m.now(), this.m.cfg.fableReset.tz);
    for (const s of slots) {
      const dir = slotPath(this.m.cfg, s);
      if (!fs.existsSync(dir)) {
        this.vals.set(s.id, { at: this.m.now(), git: null });
        continue;
      }
      try {
        const git = await this.status(dir);
        if (git) git.today = await this.commits(dir, since).catch(() => null); // 못 세면 안 보인다
        this.vals.set(s.id, { at: this.m.now(), git });
      } catch (e) {
        const msg = String((e && (e.code || e.message)) || e).slice(0, 60);
        this.m.warnOnce(`git:${s.id}:${msg}`, { kind: 'system', action: 'git 상태 못 읽음', slot: s.id, text: msg });
        continue;
      }
      this.m.clearWarns(`git:${s.id}:`); // 읽혔다 — 그 슬롯의 못 읽음 경고는 풀렸다 (다시 나면 다시 남긴다 · 리뷰 2026-12-02)
    }
  }

  /** 화면 값 (없으면 null) */
  view(id) {
    const v = this.on && this.vals.get(id);
    return v && v.git ? { ...v.git, at: v.at } : null;
  }
}

module.exports = { GitWatch };
