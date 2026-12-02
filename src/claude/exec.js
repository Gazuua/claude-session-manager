'use strict';
/* 데몬이 claude 실행 파일을 부르는 곳 (Fable 확인 · 로그인 상태 · 버전 · 업데이트) — 탭에서 띄우는 것은 bin/tab.js
 * claudePath 는 .exe 만 부른다: Node 는 .cmd · .bat 을 셸 없이 못 띄우고 (execFile → 그 자리에서 EINVAL · CVE-2024-27980 뒤)
 * 셸을 거치는 실행은 쓰지 않는다 (src/README.md) — npm 으로 깐 claude.cmd 는 안 받는다 · claude.exe 경로를 적는다 (2026-12-02 리뷰) */
const { execFile } = require('node:child_process');

const isExe = (p) => typeof p === 'string' && /\.exe$/i.test(p);

/** execFile 과 같은 모양 · .exe 가 아니면 부르지 않고 code NOT_EXE 오류로 cb (EINVAL 대신 까닭이 보이게) */
function execClaude(file, args, opts, cb) {
  if (!isExe(file)) {
    const err = Object.assign(new Error('claudePath: claude.exe 경로만 (.cmd · .bat 은 셸 없이 못 띄운다)'), { code: 'NOT_EXE' });
    process.nextTick(cb, err, '', '');
    return null;
  }
  return execFile(file, args, opts, cb);
}

module.exports = { execClaude, isExe };
