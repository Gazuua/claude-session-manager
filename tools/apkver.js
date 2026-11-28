'use strict';
/* 안드로이드 앱 버전 (SPEC 14.14 · 사용자 요청 2026-11-28)
 *   v1.M.m: 기능 묶음은 M (m = 0) · 고침만 있으면 m
 *   versionCode = 1,000,000 + M×1000 + m (늘 커진다 → 덮어 깔린다) · versionName = "1.M.m"
 *   번호 없던 빌드 = 1.0.0 → 첫 고침 1.0.1 · 첫 기능 묶음 1.1.0
 * 여기는 값만 (tools/apk.js 가 쓴다) */
const VERSION_RE = /^(\d+)\.(\d+)\.(\d+)$/;
const APK_RE = /^csm-v(\d+\.\d+\.\d+)\.apk$/;

/** '1.2.3' → 1002003 · 형식이 아니면 null */
function codeOf(version) {
  const m = VERSION_RE.exec(String(version));
  if (!m) return null;
  const [a, b, c] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (b >= 1000 || c >= 1000) return null;
  return a * 1_000_000 + b * 1000 + c;
}

/** 다음 버전: minor = M+1 · m=0 / patch = m+1 (앞 버전이 없으면 1.0.0 에서) */
function nextVersion(prev, kind) {
  const m = prev ? VERSION_RE.exec(prev) : null;
  const [a, b, c] = m ? [Number(m[1]), Number(m[2]), Number(m[3])] : [1, 0, 0];
  return kind === 'minor' ? `${a}.${b + 1}.0` : `${a}.${b}.${c + 1}`;
}

/** 바뀐 것: 커밋 제목에서 (오래된 것부터 받는다) — 「: 」 앞의 머리말은 두고 · 병합 커밋 · 문서만 고친 것은 빼고 · 같은 줄은 한 번 · 12줄까지 */
function summarize(subjects, max = 12) {
  const out = [];
  for (const s of subjects) {
    const t = String(s).trim();
    if (!t || /^Merge /.test(t) || /^문서:/.test(t)) continue;
    if (!out.includes(t)) out.push(t.slice(0, 120));
  }
  return out.slice(-max);
}

/** 지울 APK 파일 이름: 버전 붙은 것을 번호 높은 순으로 keep 개만 남긴다 (그 밖의 파일은 그대로) */
function prune(names, keep = 10) {
  const n = keep >= 1 ? Math.floor(keep) : 1;
  return names
    .map((name) => ({ name, code: codeOf((APK_RE.exec(name) || [])[1] || '') }))
    .filter((x) => x.code !== null)
    .sort((x, y) => y.code - x.code)
    .slice(n)
    .map((x) => x.name);
}

module.exports = { VERSION_RE, APK_RE, codeOf, nextVersion, summarize, prune };
