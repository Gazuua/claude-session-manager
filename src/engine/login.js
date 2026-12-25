'use strict';
/* Claude Code 로그인 만료 (사용자 요청 2026-11-28 · SPEC 14.2 · FINDINGS 10.37)
 * 로그인이 끝나면 모든 세션과 Fable 확인(claude -p)이 한꺼번에 막힌다 → 끝나기 전에 알린다
 * - 확인: 한 시간마다 · 로그인 파일이 바뀌면 바로 (다시 로그인했는데 옛 시각이 한 시간 남아 있었다 · FINDINGS 10.79) · 설정 화면의 확인 단추 · 기록에 인증 오류가 보이면 곧 (5분에 한 번까지) — 묻는 것은 claude/auth.js
 * - 끝나기 7일 전부터 화면(세션 화면 맨 위 · 설정)과 로그 · 끝났거나 로그아웃이면 경고
 * - 로그는 단계(곧 끝남 · 끝남 · 로그아웃)와 끝나는 시각이 바뀔 때 한 번 (state.loginWarned — 데몬을 다시 띄워도 되풀이하지 않는다)
 *   다시 로그인해 끝나는 시각이 늦어지면 「로그인 갱신」 */
const fs = require('node:fs');
const path = require('node:path');
const { fmtStamp } = require('../lib/schedule.js');

const CHECK_MS = 3_600_000;
const SOON_GAP_MS = 5 * 60_000;
const WARN_MS = 7 * 86_400_000;

/** 기록의 API 오류가 인증 쪽인가 (형식을 본 적은 없다 — 맞으면 다시 확인할 뿐 판단은 claude auth status 로 · FINDINGS 10.37) */
const AUTH_RE = /auth|login|oauth|token|unauthori[sz]ed|\b401\b/i;
const authError = (r) => !!r && r.k === 'err' && (AUTH_RE.test(r.apiError || '') || AUTH_RE.test(r.error || ''));

/** 로그인 파일이 바뀌었는지 알 표시 (고친 시각 · 크기만 — 안에 토큰이 있어 읽지 않는다) · 없으면 null */
function fileMark(cfg) {
  try {
    const st = fs.statSync(path.join(cfg.claudeHome, '.credentials.json'));
    return `${st.mtimeMs}:${st.size}`;
  } catch {
    return null;
  }
}

class LoginWatch {
  /** m: 감시(monitor) — cfg · state · events · now · save
   *  fn: claude/auth.js 의 authStatus (데몬만 넘긴다 — 없으면 기능 꺼짐 · 시험은 가짜) */
  constructor(m, fn) {
    this.m = m;
    this.fn = fn;
    this.state = { loggedIn: null, expiresAt: null, checkedAt: null, error: null, checking: false };
    this.soonAt = null;
    this.mark = null; // 지난 확인 때의 로그인 파일
    this.moved = null; // 그 뒤에 바뀐 것을 본 표시 (다음 점검에도 같으면 다 쓴 것)
  }

  /** 점검마다: 확인할 때가 됐는지 */
  due(t) {
    const s = this.state;
    if (!this.fn || s.checking) return false;
    if (!s.checkedAt) return true;
    if (this.soonAt !== null && t >= this.soonAt) return true;
    return this.fileMoved() || t - s.checkedAt >= CHECK_MS;
  }

  /** 지난 확인 뒤에 로그인 파일이 바뀌었나 — 쓰는 중에 묻지 않게 두 번 이어 같을 때 */
  fileMoved() {
    const now = fileMark(this.m.cfg);
    if (now === this.mark) {
      this.moved = null;
      return false;
    }
    const settled = this.moved !== null && this.moved.mark === now;
    this.moved = { mark: now };
    return settled;
  }

  /** 기록에 인증 오류 → 곧 다시 확인 (지난 확인에서 5분 뒤부터) */
  soon(t) {
    const at = Math.max(t, (this.state.checkedAt || 0) + SOON_GAP_MS);
    if (this.soonAt === null || at < this.soonAt) this.soonAt = at;
  }

  async check() {
    const s = this.state;
    if (!this.fn || s.checking) return this.view();
    s.checking = true;
    this.mark = fileMark(this.m.cfg); // 묻기 전에 — 묻는 사이에 바뀐 것은 다음에 다시 본다
    this.moved = null;
    try {
      const r = await this.fn(this.m.cfg);
      s.loggedIn = r.loggedIn;
      s.expiresAt = r.expiresAt;
      s.error = null;
    } catch (e) {
      s.error = `확인 실패 · ${(e && e.code) || 'error'}`;
    } finally {
      s.checking = false;
      s.checkedAt = this.m.now();
      this.soonAt = null;
    }
    this.judge(s.checkedAt);
    return this.view();
  }

  /** 알릴 단계: null(괜찮음 · 모름) · soon(7일 안) · expired(끝남) · out(로그아웃) */
  level(t = this.m.now()) {
    const s = this.state;
    if (s.loggedIn === false) return 'out';
    if (!s.expiresAt) return null;
    if (s.expiresAt <= t) return 'expired';
    return s.expiresAt - t <= WARN_MS ? 'soon' : null;
  }

  /** 단계 · 끝나는 시각이 바뀌면 로그 한 번 */
  judge(t) {
    const st = this.m.state;
    const lv = this.level(t);
    const key = lv ? `${lv}:${this.state.expiresAt || ''}` : null;
    const was = st.loginWarned || null;
    if (key === was) return;
    const when = this.state.expiresAt ? fmtStamp(this.state.expiresAt, this.m.cfg.fableReset.tz) : '';
    const ev = this.m.events;
    if (lv === 'soon') ev.append({ kind: 'system', level: 'warn', action: '로그인 만료 예정', text: `${when} · claude auth login` });
    else if (lv === 'expired') ev.append({ kind: 'system', level: 'warn', action: '로그인 끝남', text: `${when} · claude auth login` });
    else if (lv === 'out') ev.append({ kind: 'system', level: 'warn', action: '로그아웃됨', text: 'claude auth login' });
    else ev.append({ kind: 'system', action: '로그인 갱신', text: when });
    st.loginWarned = key;
    this.m.save();
  }

  /** 화면용 (기능이 꺼져 있으면 null) */
  view(t = this.m.now()) {
    if (!this.fn) return null;
    const s = this.state;
    return { loggedIn: s.loggedIn, expiresAt: s.expiresAt, checkedAt: s.checkedAt, error: s.error, checking: s.checking, level: this.level(t) };
  }
}

module.exports = { LoginWatch, authError };
