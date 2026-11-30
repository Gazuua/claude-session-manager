'use strict';
/* 경로 비교 (Windows): 절대 경로 · 끝 구분자 없이 · 소문자 — 같은 폴더인지 볼 때만 쓴다 (표시용 아님)
 * 슬롯 폴더 값 (SPEC 12.1): 워크스페이스 기준 상대 경로의 모양 검사 — 설정(defaultSlots) · 슬롯 목록 · 대시보드가 같은 규칙을 쓴다 */
const path = require('node:path');

const normDir = (p) => path.resolve(p).replace(/[\\/]+$/, '').toLowerCase();

const MAX_DEPTH = 6; // 워크스페이스 아래 몇 단계까지
const SEG_BAD = /[\\/:*?"<>|;\x00-\x1f]/; // 마디에 못 쓰는 글자 (; 는 WT 명령 구분자)

/** 슬롯 폴더 값(상대 경로) → 마디들 · 틀리면 null — 구분은 / 또는 \\ · 빈 마디 · . · .. · 드라이브(:) · 너무 깊으면 틀림 */
function dirParts(dir) {
  if (typeof dir !== 'string' || !dir || dir.length > 240) return null;
  const parts = dir.split(/[\\/]/);
  if (parts.length > MAX_DEPTH) return null;
  for (const p of parts) if (!p || p === '.' || p === '..' || SEG_BAD.test(p)) return null;
  return parts;
}
/** 저장 · 비교용 모양 (마디를 / 로) — 틀리면 null */
const normRel = (dir) => {
  const p = dirParts(dir);
  return p ? p.join('/') : null;
};

module.exports = { normDir, MAX_DEPTH, SEG_BAD, dirParts, normRel };
