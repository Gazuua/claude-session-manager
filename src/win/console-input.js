'use strict';
/* 세션 탭에 입력 보내기 — 작업 재개 · 마치고 중단 · 즉시 중단 (사용자 요청 2026-11-12 · SPEC 18.1) · 셸 탭 깨우기 (SPEC 10)
 * - 그 탭의 콘솔에 붙어 입력 이벤트를 쓴다 = 그 탭에서 글을 치고 Enter / Esc 를 누른 것과 같다
 *   (탭의 셸 · 래퍼 · claude 는 같은 콘솔을 쓴다 · claude 가 도는 동안 셸 · 래퍼는 입력을 읽지 않는다)
 * - 대상 확인 — 하나라도 다르면 쓰지 않는다
 *     셸 탭:   그 탭의 셸 pid · 실제 시작 시각 = 등록 값 · 이름 pwsh · 명령줄에 bin\tab.ps1 과 -Slot <id>
 *     래퍼 탭: 래퍼 pid · 실제 시작 시각 = 등록 값 · 이름 node · 명령줄에 bin\tab.js 와 --slot <id>
 * - 보내는 글은 설정의 정해진 문장만 (대시보드에서 아무 글이나 보낼 수 없다) · 한 줄
 * - 쓰는 것은 한 번 하고 끝나는 프로세스가 한다 (win/once.js → win/native/console.js) — 탭마다 따로라 여럿을 함께 넣을 수 있다
 * - 글 → 0.3초 쉼 → Enter (한 덩어리로 들어가 붙여넣기로 보이지 않게) · Esc 는 Claude Code 의 「중단」
 * - 슬래시 명령은 화면을 보고 친다 (sendCommand · 2026-12-31): 입력칸이 비어 있을 때만 · 친 글이 그대로 들어간 것을 보고 Enter — 일하는 중에도 끊지 않고 넣을 수 있다
 * - 깨우는 키(F24)는 키보드에 없는 키다: 탭의 PowerShell 이 프롬프트가 비어 있을 때만 claude 를 실행한다 (bin/tab.ps1)
 *   다른 프로그램이 앞에서 돌고 있으면 그 프로그램에는 아무것도 들어가지 않는다 (FINDINGS 10.33) */
const { queryProcesses, SHELL_NAME_RE } = require('./proc.js');
const { runOnce } = require('./once.js');
const { RESET } = require('../lib/term.js');

const TAB_PS1_RE = /[\\/]bin[\\/]tab\.ps1\b/i;
const slotArg = (flag, id) => new RegExp(`${flag}\\s+"?${id}"?(\\s|$)`, 'i');
/** 그 프로세스(이름 · 명령줄)가 그 슬롯 탭의 셸인가: PowerShell · 명령줄에 bin\tab.ps1 과 -Slot <id> */
const isSlotShell = (p, id) => !!p && SHELL_NAME_RE.test(p.name) && TAB_PS1_RE.test(p.cmdline || '') && slotArg('-Slot', id).test(p.cmdline || '');

/** 대상 래퍼 확인 (래퍼 탭) */
async function verifyWrapper({ slot, st, query = queryProcesses }) {
  if (!st || !Number.isInteger(st.wrapperPid) || !st.wrapperStart) return { ok: false, why: '래퍼 없음' };
  let m;
  try {
    m = await query([st.wrapperPid], { cmdline: true });
  } catch {
    return { ok: false, why: '프로세스 확인 실패' };
  }
  const p = m.get(st.wrapperPid);
  if (!p) return { ok: false, why: '래퍼 없음' };
  if (p.start !== st.wrapperStart) return { ok: false, why: '시작 시각 다름' };
  if (!/^node$/i.test(p.name)) return { ok: false, why: '이름 다름' };
  const cl = p.cmdline || '';
  if (!/[\\/]bin[\\/]tab\.js\b/i.test(cl) || !slotArg('--slot', slot.id).test(cl)) return { ok: false, why: '명령줄 다름' };
  return { ok: true, pid: st.wrapperPid };
}

/** 대상 셸 확인 (셸 탭): 그 슬롯 탭의 PowerShell 인가 */
async function verifyShellTab({ slot, st, query = queryProcesses }) {
  if (!st || !Number.isInteger(st.shellPid) || !st.shellStart) return { ok: false, why: '셸 없음' };
  let m;
  try {
    m = await query([st.shellPid], { cmdline: true });
  } catch {
    return { ok: false, why: '프로세스 확인 실패' };
  }
  const p = m.get(st.shellPid);
  if (!p) return { ok: false, why: '셸 없음' };
  if (p.start !== st.shellStart) return { ok: false, why: '시작 시각 다름' };
  if (!SHELL_NAME_RE.test(p.name)) return { ok: false, why: '이름 다름' };
  const cl = p.cmdline || '';
  if (!TAB_PS1_RE.test(cl) || !slotArg('-Slot', slot.id).test(cl)) return { ok: false, why: '명령줄 다름' };
  return { ok: true, pid: st.shellPid };
}

/** 그 슬롯 탭의 콘솔에 붙을 대상: 셸 탭이면 셸 · 아니면 래퍼 */
function verifyTab(o) {
  const st = o.st;
  return st && Number.isInteger(st.shellPid) && st.shellStart ? verifyShellTab(o) : verifyWrapper(o);
}

const KEYS = new Set(['f24']); // 깨우는 키 (win/native/console.js KEYS)
const pidOk = (pid) => {
  if (!Number.isInteger(pid) || pid <= 4) throw new Error('pid');
};

/** 콘솔에 쓰기 (확인은 부르는 쪽이 먼저 · verifyTab) — 한 줄 · 1000자까지 · 정해 둔 키만 */
async function sendInput(pid, { text = '', enter = false, esc = false, key = null } = {}, { run = runOnce } = {}) {
  pidOk(pid);
  if (typeof text !== 'string' || /[\r\n]/.test(text) || text.length > 1000) throw new Error('text');
  if (key !== null && !KEYS.has(key)) throw new Error('key');
  await run({ op: 'input', pid, text, enter: !!enter, esc: !!esc, key });
}

/** 슬래시 명령 하나를 화면을 보고 친다 (SPEC 8.3 · 확인은 부르는 쪽이 먼저 · verifyTab) → done · sent · draft · covered (win/native/console.js command)
 *  화면은 그 프로세스 안에서 입력칸 · 확인 창 · 결과 글을 찾는 데만 쓰고 버린다 (데몬에는 네 낱말만 온다) */
async function sendCommand(pid, { text, seen = null, waitMs = 0, blind = false }, { run = runOnce } = {}) {
  pidOk(pid);
  if (typeof text !== 'string' || !/^\/[\x20-\x7e]{1,200}$/.test(text)) throw new Error('text');
  return run({ op: 'command', pid, text, seen, waitMs, blind: !!blind });
}

/** 그 탭의 터미널 모드를 되돌린다 (SPEC 10.3 · 확인은 부르는 쪽이 먼저 · verifyShellTab): 손으로 띄운 claude 를 데몬이 끈 뒤 그 탭 콘솔에 붙어
 *  - 화면 쪽: 정해진 글(lib/term.js RESET — bin/tab.js 와 같은 것)을 쓴다 → 마우스 추적 · 포커스 알림 · 키보드 확장이 풀린다
 *  - 입력 쪽: claude 가 켜 둔 VT 입력 · 마우스 · 창 입력을 끄고 보통 입력(처리 · 줄 · 되울림)으로 (bin/tab.js 의 raw 켰다 끄기와 같다)
 *  claude 가 래퍼 없이 강제로 끝나면 이것이 남아 마우스를 움직일 때마다 이스케이프 글이 프롬프트에 쳐진다 → 깨우는 키(F24)도 「치는 중」으로 보고 안 먹는다 (FINDINGS 10.75) */
async function resetConsole(pid, { run = runOnce } = {}) {
  pidOk(pid);
  await run({ op: 'reset', pid, seq: RESET });
}

module.exports = { verifyWrapper, verifyShellTab, verifyTab, isSlotShell, sendInput, sendCommand, resetConsole };
