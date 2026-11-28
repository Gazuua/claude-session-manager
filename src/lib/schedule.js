'use strict';
/* 시각 계산 (SPEC 7.2 · 16): 안에서는 UTC epoch ms · 화면과 로그 글자는 설정 시간대(Asia/Seoul)
 * Fable 복귀 예정 = 오류 기록의 resetsAt → 없으면 감지 시각 뒤의 첫 토요일 13:00 (config fableReset) */

const WD = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
const KO_WD = ['일', '월', '화', '수', '목', '금', '토'];
const fmts = new Map();

function partsFormat(tz) {
  let f = fmts.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      weekday: 'short',
    });
    fmts.set(tz, f);
  }
  return f;
}

/** 그 시각의 현지 벽시계 (초까지) */
function tzParts(ms, tz) {
  const o = {};
  for (const p of partsFormat(tz).formatToParts(new Date(ms))) o[p.type] = p.value;
  return { y: +o.year, mo: +o.month, d: +o.day, h: +o.hour, mi: +o.minute, s: +o.second, wd: WD[o.weekday] };
}

/** 현지 - UTC (ms) */
function tzOffset(ms, tz) {
  const p = tzParts(ms, tz);
  const floored = Math.floor(ms / 1000) * 1000;
  return Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s) - floored;
}

/** 현지 벽시계 → UTC ms (서머타임 경계는 두 번 맞춰 본다 · 서울은 서머타임 없음) */
function zonedToUtc(y, mo, d, h, mi, tz) {
  const wall = Date.UTC(y, mo - 1, d, h, mi);
  let guess = wall - tzOffset(wall, tz);
  guess = wall - tzOffset(guess, tz);
  return guess;
}

/** afterMs 보다 뒤의 첫 「매주 weekday time」 (같은 시각이면 다음 주) */
function nextWeekly(afterMs, { weekday, time, tz }) {
  const [hh, mm] = time.split(':').map(Number);
  const p = tzParts(afterMs, tz);
  let add = (weekday - p.wd + 7) % 7;
  for (let i = 0; i < 3; i++, add += 7) {
    const day = new Date(Date.UTC(p.y, p.mo - 1, p.d + add));
    const cand = zonedToUtc(day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate(), hh, mm, tz);
    if (cand > afterMs) return cand;
  }
  throw new Error('nextWeekly: 계산 실패');
}

/** 한도 오류 → 복귀 예정 시각 */
function blockedUntil(limit, fableReset) {
  if (limit && Number.isFinite(limit.resetsAt) && limit.resetsAt > 0) return limit.resetsAt;
  return nextWeekly(limit && Number.isFinite(limit.t) ? limit.t : Date.now(), fableReset);
}

const pad = (n) => String(n).padStart(2, '0');

/** 그 시각이 든 현지 날짜 `2026-11-28` · 그날 0시(UTC ms) — 오늘 한 일 (SPEC 14.13) */
const dayKey = (ms, tz) => {
  const p = tzParts(ms, tz);
  return `${p.y}-${pad(p.mo)}-${pad(p.d)}`;
};
function dayStart(ms, tz) {
  const p = tzParts(ms, tz);
  return zonedToUtc(p.y, p.mo, p.d, 0, 0, tz);
}

/** 2026-11-14 (토) 13:00 (DESIGN 2.3 · hyper_hq 6.2.3) */
function fmtStamp(ms, tz) {
  const p = tzParts(ms, tz);
  return `${p.y}-${pad(p.mo)}-${pad(p.d)} (${KO_WD[p.wd]}) ${pad(p.h)}:${pad(p.mi)}`;
}

module.exports = { tzParts, nextWeekly, blockedUntil, fmtStamp, dayKey, dayStart };
