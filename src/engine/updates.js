'use strict';
/* Claude Code 업데이트 관리 (사용자 요청 2026-11-12 · SPEC 14.2 설정 · 데몬)
 * 최신 버전 확인 · 설치(claude update) · 설치 버전보다 낮은 세션 재시작 — 실제로 묻고 실행하는 것은 claude/releases.js */
const { cmpVer } = require('../claude/releases.js');

const UPDATE_CHECK_MS = 3 * 3_600_000; // 최신 버전 확인 간격

class UpdateManager {
  /** m: 감시(monitor) — cfg · events · now · kick · snap · restarter(옛 버전 세션 재시작)
   *  fns: claude/releases.js 의 함수들 (데몬만 넘긴다 — 없으면 이 기능은 꺼짐 · 테스트는 가짜) */
  constructor(m, fns) {
    this.m = m;
    this.fns = fns;
    this.state = { channel: null, installed: null, latest: null, checkedAt: null, error: null, checking: false, updating: false };
  }

  /** 점검마다: 확인할 때가 됐는지 (기다리지 않고 부른다) */
  due(t) {
    const u = this.state;
    return !!this.fns && !u.checking && (!u.checkedAt || t - u.checkedAt >= UPDATE_CHECK_MS);
  }

  /** 최신 · 설치 버전 확인 — 새 버전이 처음 보이면 로그 */
  async check() {
    const u = this.state;
    if (!this.fns || u.checking) return u;
    u.checking = true;
    try {
      u.channel = this.fns.updateChannel(this.m.cfg.claudeHome);
      // 최신 확인은 바깥 주소(downloads.claude.ai)라 updateCheck 로 끌 수 있다 (SPEC 15.1 · 로컬 모드 PC) — 꺼져 있으면 설치 버전만
      const wantLatest = this.m.cfg.updateCheck !== false;
      const [latest, installed] = await Promise.allSettled([wantLatest ? this.fns.fetchLatest(u.channel) : Promise.resolve(null), this.fns.installedVersion(this.m.cfg)]);
      const prev = u.latest;
      const prevInstalled = u.installed;
      if (latest.status === 'fulfilled' && latest.value) u.latest = latest.value;
      if (installed.status === 'fulfilled') u.installed = installed.value;
      u.error = latest.status === 'rejected' ? `최신 확인 실패 · ${latest.reason.code || 'error'}` : installed.status === 'rejected' ? `설치 버전 확인 실패 · ${installed.reason.code || 'error'}` : null;
      u.checkedAt = this.m.now();
      // Claude Code 가 스스로 업데이트했다 (자동 업데이트 채널) — 형식 점검이 그 버전을 본다 (SPEC 14.12)
      if (prevInstalled && u.installed && u.installed !== prevInstalled && !u.updating) this.m.events.append({ kind: 'system', action: 'Claude Code 바뀜', text: `${prevInstalled} → ${u.installed}` });
      if (u.latest && u.installed && cmpVer(u.latest, u.installed) > 0 && u.latest !== prev) this.m.events.append({ kind: 'system', action: '업데이트 있음', text: `${u.installed} → ${u.latest}` });
    } finally {
      u.checking = false;
    }
    return u;
  }

  /** claude update — 결과는 다시 읽은 설치 버전으로 판단 · 떠 있는 세션은 그대로 (다시 띄울 때 새 버전) */
  async install() {
    const m = this.m;
    const u = this.state;
    if (!this.fns) return { ok: false, status: 503, error: 'updater' };
    if (u.updating) return { ok: false, status: 409, error: 'updating' };
    if (m.cfg.dryRun) {
      m.events.append({ kind: 'system', action: '업데이트 (dry-run)', text: `${u.installed || '?'} → ${u.latest || '?'}` });
      return { ok: true, dryRun: true };
    }
    u.updating = true;
    const before = u.installed;
    try {
      const r = await this.fns.runUpdate(m.cfg);
      let after = null;
      try {
        after = await this.fns.installedVersion(m.cfg);
        u.installed = after;
      } catch {
        // 아래에서 실패로
      }
      if (after && before && cmpVer(after, before) > 0) {
        m.events.append({ kind: 'system', action: '업데이트', text: `${before} → ${after}` });
        return { ok: true, from: before, to: after };
      }
      if (r.upToDate) {
        m.events.append({ kind: 'system', action: '업데이트 · 이미 최신', text: after || before || '' });
        return { ok: true, upToDate: true };
      }
      m.events.append({ kind: 'system', level: 'warn', action: '업데이트 실패', text: r.locked ? 'claude.exe 잠김 · 세션이 쓰는 중' : `코드 ${r.code}` });
      return { ok: false, status: 500, error: r.locked ? 'locked' : 'failed' };
    } finally {
      u.updating = false;
      m.kick();
    }
  }

  /** 화면의 「업데이트」: 몇 분 걸릴 수 있어(내려받기) 기다리지 않고 시작만 · 결과는 로그 · 화면은 updating 으로 */
  start() {
    if (!this.fns) return { ok: false, status: 503, error: 'updater' };
    if (this.state.updating) return { ok: false, status: 409, error: 'updating' };
    this.install().catch((e) => this.m.events.append({ kind: 'system', level: 'warn', action: '업데이트 실패', text: String(e.code || 'error') }));
    return { ok: true, started: true };
  }

  /** 설치 버전보다 낮은 버전으로 떠 있는 래퍼 세션 */
  outdated(views = this.m.snap ? this.m.snap.slots : []) {
    const inst = this.state.installed;
    if (!inst) return [];
    return views.filter((v) => v.running && v.wrapper && v.version && cmpVer(v.version, inst) < 0);
  }

  /** 옛 버전 세션 재시작 (쉴 때부터 · 이유 「Claude Code 업데이트」 · 이어서 진행 메시지는 설정(이어서 진행 · SPEC 9)을 따른다) */
  restartOutdated() {
    const m = this.m;
    const list = this.outdated();
    if (!list.length) return { ok: false, status: 409, error: 'none' };
    for (const v of list) m.restarter.enqueue({ slot: v.id, reason: 'Claude Code 업데이트', bySetting: true, restart: true, when: 'idle', user: true }); // 새 버전으로 다시 띄우는 것이 목적 — 명령을 넣지 않는다 (SPEC 8.3)
    m.events.append({ kind: 'restart', action: '재시작 예약 · Claude Code 업데이트', text: `${list.map((v) => v.title).join(' ')} · ${this.state.installed}` });
    m.kick();
    return { ok: true, queued: list.map((v) => v.id) };
  }

  /** 화면용 (기능이 꺼져 있으면 null) */
  view(views) {
    return this.fns ? { ...this.state, outdated: this.outdated(views).length } : null;
  }
}

module.exports = { UpdateManager };
