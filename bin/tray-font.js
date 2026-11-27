'use strict';
/* 알림 창 글꼴 (SPEC 15.1) — PC 트레이가 뜰 때 부른다: 화면 글꼴 web/fonts/PretendardVariable.woff2 를 TrueType 으로 풀어 둔다
 *   node bin/tray-font.js <풀어 둘 .ttf>
 * Windows 의 GDI 는 WOFF2 를 못 읽는다 → src/lib/woff2.js (Node 기본 모듈만) · 이미 있고 원본보다 새것이면 그대로 둔다
 * 끝 코드: 0 = 있음 (경로를 찍는다) / 1 = 실패 / 2 = 사용법 */
const fs = require('node:fs');
const path = require('node:path');
const { decodeWoff2 } = require('../src/lib/woff2.js');

const SRC = path.join(__dirname, '..', 'web', 'fonts', 'PretendardVariable.woff2');

function ensureFont(out, src = SRC) {
  const s = fs.statSync(src);
  try {
    if (fs.statSync(out).mtimeMs >= s.mtimeMs) return { out, made: false };
  } catch {
    /* 없음 */
  }
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const tmp = `${out}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, decodeWoff2(fs.readFileSync(src)));
  fs.renameSync(tmp, out);
  return { out, made: true };
}

if (require.main === module) {
  const out = process.argv[2];
  if (!out || !/\.ttf$/i.test(out)) {
    console.error('사용: node bin/tray-font.js <풀어 둘 .ttf>');
    process.exitCode = 2;
  } else {
    try {
      console.log(ensureFont(path.resolve(out)).out);
    } catch (e) {
      console.error(String((e && e.message) || e));
      process.exitCode = 1;
    }
  }
}

module.exports = { ensureFont, SRC };
