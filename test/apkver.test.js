'use strict';
/* 안드로이드 앱 버전 번호 (tools/apkver.js · SPEC 14.14): v1.M.m · versionCode · 다음 번호 · 바뀐 것 · 옛 파일 정리 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { codeOf, nextVersion, summarize, prune } = require('../tools/apkver.js');

test('버전 번호: v1.M.m ↔ versionCode (1,000,000 + M×1000 + m) · 형식이 아니면 null', () => {
  assert.equal(codeOf('1.0.0'), 1_000_000);
  assert.equal(codeOf('1.2.3'), 1_002_003);
  assert.equal(codeOf('2.10.999'), 2_010_999);
  for (const bad of ['1.2', 'v1.2.3', '1.1000.0', '1.0.1000', '2026.1128.1837', 'dev', '']) assert.equal(codeOf(bad), null, bad);
  assert.ok(codeOf('1.10.0') > codeOf('1.9.999'), '늘 커진다');
});

test('다음 번호: 고침 = m+1 · 기능 묶음 = M+1 · m=0 · 앞 버전이 없으면 1.0.0 에서', () => {
  assert.equal(nextVersion(null, 'patch'), '1.0.1');
  assert.equal(nextVersion(null, 'minor'), '1.1.0');
  assert.equal(nextVersion('1.1.0', 'patch'), '1.1.1');
  assert.equal(nextVersion('1.1.7', 'minor'), '1.2.0');
  assert.equal(nextVersion('깨진 값', 'patch'), '1.0.1');
});

test('바뀐 것: 커밋 제목 — 병합 · 문서만 고친 것은 빼고 · 같은 줄은 한 번 · 12줄까지', () => {
  assert.deepEqual(summarize(['안드로이드 앱: 알림', 'Merge branch x', '문서: SPEC', '안드로이드 앱: 알림', '  앱 버전 번호  ', '']), ['안드로이드 앱: 알림', '앱 버전 번호']);
  assert.equal(summarize(Array.from({ length: 20 }, (_, i) => `고침 ${i}`)).length, 12);
  assert.equal(summarize(Array.from({ length: 20 }, (_, i) => `고침 ${i}`)).at(-1), '고침 19', '최근 것이 남는다');
});

test('옛 파일 정리: 버전 붙은 APK 를 번호 높은 순으로 10개만 · 그 밖의 파일은 그대로', () => {
  const names = ['csm.apk', 'csm.json', 'release.jks', 'releases.json', ...Array.from({ length: 12 }, (_, i) => `csm-v1.1.${i}.apk`), 'csm-v1.2.0.apk'];
  assert.deepEqual(prune(names).sort(), ['csm-v1.1.0.apk', 'csm-v1.1.1.apk', 'csm-v1.1.2.apk']);
  assert.deepEqual(prune(['csm-v1.1.0.apk', 'csm-v1.1.1.apk'], 1), ['csm-v1.1.0.apk']);
  assert.deepEqual(prune(['csm.apk']), []);
});
