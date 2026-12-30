'use strict';
/* Windows 도우미 (SPEC 14.17) — 데몬이 하나 띄워 두고 물어본다 (src/win/helper.js · 표준 입력 한 줄 = 물음 하나 · 표준 출력 한 줄 = 답 하나 · JSON)
 *   { id, op, ...인자 } → { id, r: 답 } · { id, error }   ·  뜨지 못하면 { fatal } 한 줄 뒤 끝난다
 *   op: usage 프로세스 표(자원) · counters GPU · 네트워크 · query 프로세스 몇 개 · procs 모든 프로세스와 명령줄 · focus 탭으로 · arrange 탭을 순서대로
 * - Windows 함수를 바로 부른다 (node:ffi · src/win/native) — 잘못되면 프로세스째 죽을 수 있어서 데몬과 따로 돈다
 * - 프로세스를 끄지 않고 · 탭에 글을 넣지 않고 · 파일을 쓰지 않고 · 바깥과 주고받지 않는다
 * - 입력이 닫히면(데몬이 끝나거나 그만 쓰면) 같이 끝난다 */
const readline = require('node:readline');

const say = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
let P;
let C;
let T;
try {
  P = require('../src/win/native/process.js');
  C = require('../src/win/native/counters.js');
  T = require('../src/win/native/tabs.js');
} catch (e) {
  say({ fatal: e.code === 'ERR_UNKNOWN_BUILTIN_MODULE' ? `Node ${process.version} 에 node:ffi 없음 (26.1 이상)` : String(e.message || e).slice(0, 120) });
  process.exitCode = 1;
}

const noExe = (n) => n.replace(/\.exe$/i, '');
const OPS = {
  /** 자원 화면: { ticks(100ns), rows: [[pid, 부모, 이름, 메모리, CPU, 뜬 시각]] } */
  usage: () => ({ ticks: Number(process.hrtime.bigint() / 100n), rows: P.table().map((r) => [r.pid, r.ppid, noExe(r.name), r.mem, r.cpu, Number(r.start)]) }),
  counters: () => C.read(),
  /** 프로세스 몇 개: [[pid, 시작(FILETIME 글자), 이름, 부모, 명령줄?]] — 없는 pid 는 답에 없다 */
  query: ({ pids, cmdline }) => {
    const want = new Set(pids);
    return P.table().filter((r) => want.has(r.pid)).map((r) => [r.pid, String(r.start), noExe(r.name), r.ppid, ...(cmdline ? [P.cmdline(r.pid)] : [])]);
  },
  procs: () => P.table().map((r) => [r.pid, String(r.start), r.name, r.ppid, P.cmdline(r.pid)]),
  focus: (a) => T.focus(a),
  arrange: (a) => T.arrange(a),
};

if (T) {
  readline.createInterface({ input: process.stdin }).on('line', (line) => {
    let q;
    try {
      q = JSON.parse(line);
    } catch {
      return;
    }
    try {
      if (!Object.hasOwn(OPS, q.op)) throw new Error('op');
      say({ id: q.id, r: OPS[q.op](q) });
    } catch (e) {
      say({ id: q.id, error: String((e && e.message) || e).slice(0, 120) });
    }
  });
}
