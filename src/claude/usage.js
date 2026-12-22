'use strict';
/* 사용량 파일 읽기 (5시간 · 주간 한도 · 사용자 요청 2026-11-28 · SPEC 14.9 · FINDINGS 10.39)
 * Claude Code 는 한도 사용률(rate_limits)을 statusline 스크립트의 입력으로만 준다 — 데몬이 받을 길이 없다
 * → statusline 이 받은 rate_limits 를 파일 하나에 남기고(이 PC: ~/.claude/statusline.py) 데몬은 그 파일을 읽는다
 *   모양: { "rate_limits": { "five_hour": { "used_percentage": 42, "resets_at": <초> }, "seven_day": { … } }, "at": <초>, "transcript_at": <초> }
 *   session_id = 그 값을 가진 세션 (있으면 데몬이 그 세션의 마지막 응답 시각으로 가른다 · engine/usage.js) · transcript_at = 그 값을 가진 세션의 기록 파일이 마지막으로 바뀐 때 (그 세션이 그 값을 받은 때에 가깝다 · 옛 스크립트에는 없다 · FINDINGS 10.66)
 * 한도 값(사용률 · 초기화 시각)만 꺼낸다 · 없는 칸은 null (그때 쓰는 요금제 · 모델에 따라 five_hour 가 없을 수 있다) */
const fs = require('node:fs');
const { UUID_RE } = require('./registry.js');

/** 한도 하나 → { pct, resetsAt(ms) } · 모양이 틀리면 null */
function limitOf(v) {
  if (!v || typeof v !== 'object' || !Number.isFinite(v.used_percentage) || v.used_percentage < 0 || v.used_percentage > 1000) return null;
  const r = Number.isFinite(v.resets_at) && v.resets_at > 0 ? v.resets_at * 1000 : null;
  return { pct: v.used_percentage, resetsAt: r };
}

/** 파일 내용(JSON 글자) → { fiveHour, sevenDay, at(ms), src(ms · 없으면 null), sid(있을 때만), keys } · 형식이 다르면 null */
function parseUsage(text) {
  let j;
  try {
    j = JSON.parse(String(text).replace(/^﻿/, ''));
  } catch {
    return null;
  }
  const rl = j && typeof j.rate_limits === 'object' && j.rate_limits ? j.rate_limits : null;
  if (!rl || !Number.isFinite(j.at)) return null;
  return {
    fiveHour: limitOf(rl.five_hour),
    sevenDay: limitOf(rl.seven_day),
    at: j.at * 1000,
    src: Number.isFinite(j.transcript_at) && j.transcript_at > 0 ? j.transcript_at * 1000 : null,
    ...(typeof j.session_id === 'string' && UUID_RE.test(j.session_id) ? { sid: j.session_id } : {}),
    keys: Object.keys(rl).filter((k) => /^[a-z_]{1,40}$/.test(k)).slice(0, 10), // 처음 보는 한도 이름을 알아채려고 (FINDINGS)
  };
}

/** 파일이 바뀌었을 때만 읽는다 → { mtime, usage } · 없으면 { mtime: null, usage: null } · 그대로면 null */
function readUsage(file, lastMtime) {
  let st;
  try {
    st = fs.statSync(file);
  } catch {
    return lastMtime === null ? null : { mtime: null, usage: null };
  }
  if (st.mtimeMs === lastMtime) return null;
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return null; // statusline 이 바꾸는 중 — 다음 점검에
  }
  return { mtime: st.mtimeMs, usage: parseUsage(text) };
}

module.exports = { parseUsage, readUsage };
