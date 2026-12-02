'use strict';
/* 로그 · 화면에 쓰는 짧은 글자 (서버 쪽)
 * 먼저 반올림하고 단위를 고른다 — 단위를 먼저 고르면 「60초」 · 「60분」 · 「2시간 60분」 · 「1000k」가 나왔다 (2026-12-02 리뷰) */

/** 걸린 시간: 45초 · 12분 · 2시간 5분 */
const dur = (ms) => {
  const s = Math.max(1, Math.round(ms / 1000));
  if (s < 60) return `${s}초`;
  const m = Math.round(ms / 60_000);
  if (m < 60) return `${m}분`;
  return `${Math.floor(m / 60)}시간 ${m % 60}분`;
};

/** 토큰 수: 233k · 1.2M (모르면 ?) */
const kTok = (n) => {
  if (!(Number.isFinite(n) && n > 0)) return '?';
  const k = Math.round(n / 1000);
  return k < 1000 ? `${k}k` : `${(n / 1e6).toFixed(1).replace(/\.0$/, '')}M`;
};

module.exports = { dur, kTok };
