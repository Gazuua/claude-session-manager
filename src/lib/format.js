'use strict';
/* 로그 · 화면에 쓰는 짧은 글자 (서버 쪽) */

/** 걸린 시간: 45초 · 12분 · 2시간 5분 */
const dur = (ms) =>
  ms < 60_000 ? `${Math.max(1, Math.round(ms / 1000))}초` : ms < 3_600_000 ? `${Math.round(ms / 60_000)}분` : `${Math.floor(ms / 3_600_000)}시간 ${Math.round((ms % 3_600_000) / 60_000)}분`;

/** 토큰 수: 233k · 1.2M (모르면 ?) */
const kTok = (n) => (Number.isFinite(n) && n > 0 ? (n >= 1e6 ? `${(n / 1e6).toFixed(1).replace(/\.0$/, '')}M` : `${Math.round(n / 1000)}k`) : '?');

module.exports = { dur, kTok };
