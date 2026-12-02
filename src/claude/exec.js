'use strict';
/* 데몬이 claude 실행 파일을 부르는 곳 (Fable 확인 · 로그인 상태 · 버전 · 업데이트) — 탭에서 띄우는 것은 bin/tab.js
 * claudePath 가 스크립트(.cmd · .bat · .ps1)면 부르지 않는다: Node 는 .cmd · .bat 을 셸 없이 못 띄우고 (execFile → 그 자리에서 EINVAL · CVE-2024-27980 뒤)
 * 셸을 거치는 실행은 쓰지 않는다 (src/README.md) — npm 으로 깐 claude.cmd 는 안 받는다 · claude.exe 경로를 적는다 (2026-12-02 리뷰)
 * 규칙은 설정 검사 · 탭과 하나다 (config.js isScriptPath) — 확장자 없는 값은 Windows 가 .exe 를 찾아 띄운다 */
const { execFile } = require('node:child_process');
const { isScriptPath } = require('../config.js');

const isExe = (p) => typeof p === 'string' && !isScriptPath(p);

/** execFile 과 같은 모양 · 스크립트면 부르지 않고 code NOT_EXE 오류로 cb (EINVAL 대신 까닭이 보이게) */
function execClaude(file, args, opts, cb) {
  if (!isExe(file)) {
    const err = Object.assign(new Error('claudePath: claude.exe 경로 (.cmd · .bat · .ps1 안 됨)'), { code: 'NOT_EXE' });
    process.nextTick(cb, err, '', '');
    return null;
  }
  return execFile(file, args, opts, cb);
}

module.exports = { execClaude, isExe };
