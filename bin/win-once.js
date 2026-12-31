'use strict';
/* Windows 일 하나를 하고 끝나는 프로세스 (SPEC 14.17 · src/win/once.js 가 띄운다): 표준 입력 = 물음 하나(JSON) · 표준 출력 = { r } 또는 { error }
 *   op: input 탭의 콘솔에 글 · 키 · command 슬래시 명령 (화면의 입력칸을 보고) · reset 터미널 모드 되돌리기 · exitZero 기존 탭의 cmd 를 종료 코드 0 으로 · path 레지스트리의 PATH 읽기
 * - 늘 떠 있는 도우미(win-helper.js)와 따로 두는 까닭: 남의 콘솔에 붙어 있는 동안 그 탭이 닫히면 같이 끝난다 · 도우미는 끄기 · 입력을 할 수 없게 둔다
 * - 무엇을 해도 되는지는 부르는 쪽이 먼저 확인한다 (win/console-input.js · win/kill.js) — 여기서는 값의 모양만 다시 본다 */
const OPS = {
  input: (q) => require('../src/win/native/console.js').send(q),
  command: (q) => require('../src/win/native/console.js').command(q),
  reset: (q) => require('../src/win/native/console.js').reset(q),
  exitZero: (q) => require('../src/win/native/exit-zero.js').exitZero(q),
  path: () => require('../src/win/native/registry.js').path(),
};

let s = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => (s += d));
process.stdin.on('end', () => {
  let out;
  try {
    const q = JSON.parse(s);
    if (!Object.hasOwn(OPS, q.op)) throw new Error('op');
    if (q.op !== 'path' && !(Number.isInteger(q.pid) && q.pid > 4)) throw new Error('pid');
    const r = OPS[q.op](q);
    out = { r: r === undefined ? 'ok' : r };
  } catch (e) {
    out = { error: e.code === 'ERR_UNKNOWN_BUILTIN_MODULE' ? `Node ${process.version} 에 node:ffi 없음` : String((e && e.message) || e).slice(0, 120) };
  }
  process.stdout.write(JSON.stringify(out), () => process.exit(0));
});
