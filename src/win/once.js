'use strict';
/* Windows 일 하나 (SPEC 14.17): bin/win-once.js 를 띄워 물음 하나를 주고 답을 받는다 (50ms 쯤 · 전에는 PowerShell 을 띄워 C# 을 컴파일하느라 0.28초)
 * 하는 일은 넷뿐이다: 탭의 콘솔에 글 · 키 (win/console-input.js) · 터미널 모드 되돌리기 (같은 곳) · 종료 코드 0 (win/kill.js) · PATH 읽기 (win/env-path.js)
 * 셸을 거치지 않는다 · 글은 표준 입력으로 준다 (명령줄에 남지 않는다) */
const path = require('node:path');
const { spawn } = require('node:child_process');

const SCRIPT = path.join(__dirname, '..', '..', 'bin', 'win-once.js');

/** → 답 (r) · 안 되면 던진다: code = 까닭 (attach 5 · conin 6 · Node … 에 node:ffi 없음 …) */
function runOnce(req, { timeoutMs = 15_000, spawnFn = spawn } = {}) {
  return new Promise((resolve, reject) => {
    const bad = (why) => reject(Object.assign(new Error(`${req.op} ${why}`), { code: why }));
    let child;
    try {
      child = spawnFn(process.execPath, ['--disable-warning=ExperimentalWarning', SCRIPT], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'], timeout: timeoutMs });
    } catch (e) {
      return void bad(String(e.code || e.message));
    }
    let out = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (d) => (out += d));
    child.on('error', (e) => bad(String(e.code || e.message)));
    child.stdin.on('error', () => {}); // 끝 코드가 말해 준다
    child.on('close', (code) => {
      let m = null;
      try {
        m = JSON.parse(out);
      } catch {
        // 답 없이 끝남
      }
      if (m && m.r !== undefined) resolve(m.r);
      else bad((m && m.error) || `끝남 ${code}`);
    });
    child.stdin.end(JSON.stringify(req));
  });
}

module.exports = { runOnce };
