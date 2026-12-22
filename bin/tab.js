'use strict';
/* 탭에서 claude 를 띄우는 프로그램 (SPEC 10): claude 를 같은 콘솔에서 띄우고, 끝나면 데몬에 물어 같은 탭에서 다시 띄운다
 *   셸 탭 (--shell):  보통 PowerShell 안에서 명령으로 돈다 (bin/tab.ps1 의 claude) — 사용자가 claude 를 끝내면 이것도 끝나 평소 프롬프트로 돌아간다
 *                     끝나는 코드로 셸에 알린다: 87 = 탭을 닫는다(종료 의도) · 88 = 목록에서 빠짐 · 89 = 빠져 있어 아무것도 안 띄움
 *   래퍼 탭:          WT 탭의 첫 프로세스 — 끝나면 「세션 종료됨 — Enter: 다시 시작 / q: 탭 닫기」에서 기다린다
 *   node bin/tab.js --slot <id> --config <설정 파일> [--shell [--phase start|manual]]
 *   node bin/tab.js --tidy    터미널 모드만 되돌리고 끝난다 (손으로 띄운 claude 가 강제로 끝난 뒤 · bin/tab.ps1 이 부른다)
 * - Ctrl+C · Ctrl+Break 는 래퍼가 무시한다 (claude 만 받는다)
 * - 데몬이 없으면 state.json · slots.json 을 읽기만 해서 같은 규칙으로 정한다 (파일을 고치지 않고 의도도 쓰지 않음)
 * - claude 가 오류로 끝나도 스스로 다시 띄우지 않는다 (재시작 루프 방지) → 「세션 종료됨 — Enter: 다시 시작 / q: 탭 닫기」
 * - 다시 띄우기 전에 화면을 정리한다 (전체화면 TUI 가 강제로 끝나면 대체 화면 · 마우스 · 입력 모드가 남는다) */
const http = require('node:http');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { loadConfig, resolveConfigPath, isScriptPath } = require('../src/config.js');
const { readToken, readJson } = require('../src/lib/store.js');
const { planFor } = require('../src/claude/launchplan.js');
const { launchText } = require('../src/claude/launchspec.js');
const { cleanEnv } = require('../src/lib/env.js');
const { writeLocal } = require('../src/claude/local-settings.js');
const { withFreshPath } = require('../src/win/env-path.js');
const { resetConsole } = require('../src/win/console-input.js');
const { initialState } = require('../src/engine/state.js');
const { initSlots } = require('../src/slots.js');

// 터미널 모드 되돌리기 글 (src/lib/term.js — 데몬도 손으로 띄운 claude 를 끈 뒤 같은 글을 쓴다)
const { ESC, RESET } = require('../src/lib/term.js');

const arg = (name) => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const say = (s) => process.stdout.write(`${s}\n`);
const SHELL = process.argv.includes('--shell'); // 셸 탭: 보통 PowerShell 안의 명령으로 돈다
const STARTED_AT = Date.now(); // 이 프로그램이 뜬 때 (셸 탭 · 데몬 없이 혼자 정할 때 그 전의 의도를 가려낸다)
const EXIT_CLOSE = 87; // 셸에 알림: 탭을 닫는다 (종료 의도)
const EXIT_DETACHED = 88; // 목록에서 빠짐 (claude 가 끝난 뒤 알게 됨)
const EXIT_UNMANAGED = 89; // 목록에서 빠져 있음 (아무것도 띄우지 않았다 → 셸이 보통 claude 를 띄운다)
// claude 가 끝난 뒤 데몬에 알리고 묻는 것은 짧게 기다린다 — 데몬이 연결만 받고 답을 못 하면 그동안 프롬프트가 안 돌아온다 (Ctrl+C 도 무시 · 전에는 8초 × 3 · 리뷰 2026-12-02)
//   알림(보고)을 못 해도 데몬이 점검에서 본다 · 묻기(exit)를 못 하면 혼자 정한다 (planAlone — 데몬이 탭을 다시 알아보느라 PowerShell 을 부르는 수가 있어 조금 더 기다린다)
const EXIT_REPORT_MS = 2000;
const EXIT_ASK_MS = 5000;
/** 탭에 남기는 한 줄: 래퍼 탭은 [csm] · 셸 탭은 풀어서 */
const note = (s) => say(SHELL ? `Session Manager · ${s}` : `[csm] ${s}`);
/** 끝낼 때는 직접 끝낸다: Windows 에서는 한 번 읽은 stdin 이 pause 뒤에도 프로세스를 붙잡아 탭이 닫히지 않는다 (FINDINGS 10.11) */
const quit = (code) => process.stdout.write('', () => process.exit(code));

// Ctrl+C · Ctrl+Break · 창 닫기 신호에 래퍼가 죽지 않게 (claude 는 따로 받는다 · 탭을 닫으면 Windows 가 어차피 끝낸다)
for (const sig of ['SIGINT', 'SIGBREAK']) process.on(sig, () => {});

function post(cfg, token, route, body, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const data = Buffer.from(JSON.stringify(body));
    const req = http.request(
      {
        host: '127.0.0.1',
        port: cfg.port,
        path: route,
        method: 'POST',
        headers: { Host: `127.0.0.1:${cfg.port}`, 'Content-Type': 'application/json', 'Content-Length': data.length, 'X-CSM-Token': token },
        timeout: timeoutMs,
      },
      (res) => {
        let s = '';
        res.setEncoding('utf8');
        res.on('data', (d) => (s += d));
        res.on('end', () => {
          if (res.statusCode !== 200) return reject(new Error(`HTTP ${res.statusCode}`));
          try {
            resolve(JSON.parse(s));
          } catch (e) {
            reject(e);
          }
        });
      },
    );
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    req.end(data);
  });
}

/** 데몬이 없을 때: 파일을 읽기만 해서 정한다 (깨졌거나 없으면 기본값) · 한 번 쓴 재시작 의도는 다시 쓰지 않는다 */
const usedIntents = new Set();
function planAlone(cfg, slotId, phase) {
  let slots;
  let state;
  try {
    const d = readJson(path.join(cfg.dataDir, 'slots.json'), null);
    slots = d && Array.isArray(d.slots) ? d.slots : initSlots(cfg);
  } catch {
    slots = initSlots(cfg);
  }
  try {
    state = readJson(path.join(cfg.dataDir, 'state.json'), null) || initialState();
  } catch {
    state = initialState();
  }
  state.slots = state.slots || {};
  // 셸 탭은 claude 를 칠 때마다 새 프로세스라 「한 번 쓴 의도」를 기억하지 못한다 → 이 프로그램이 뜨기 전에 남겨진 의도는 보지 않는다
  // (데몬 없이 claude 를 칠 때마다 이어서 진행 메시지 · /compact 가 다시 들어가거나 탭이 닫히지 않게 · 도는 동안 남겨진 의도는 받는다)
  if (SHELL && state.slots[slotId]) {
    const s = state.slots[slotId];
    for (const k of ['restartIntent', 'stopIntent']) if (s[k] && !(s[k].requestedAt >= STARTED_AT)) delete s[k];
  }
  return planFor({ cfg, slots, state, slotId, phase, consume: false, usedIntents });
}

/** 키를 기다린다 (Enter · q). poll() 이 실행 계획을 돌려주면 키를 기다리지 않고 그 계획으로 (재시작 · 종료 의도) */
function waitKey(poll = null, everyMs = 3000) {
  return new Promise((resolve) => {
    const stdin = process.stdin;
    const tty = !!stdin.isTTY;
    const opened = Date.now();
    let buf = '';
    let finished = false;
    let timer = null;
    const done = (k) => {
      if (finished) return;
      finished = true;
      if (timer) clearTimeout(timer);
      stdin.off('data', onData);
      stdin.pause();
      if (tty) stdin.setRawMode(false);
      resolve(k);
    };
    const tickPoll = async () => {
      if (finished || !poll) return;
      const p = await poll().catch(() => null);
      if (finished) return;
      if (p && (p.action === 'run' || p.action === 'stop')) done(p);
      else timer = setTimeout(tickPoll, everyMs);
    };
    if (poll) timer = setTimeout(tickPoll, everyMs);
    const onData = (chunk) => {
      if (tty && Date.now() - opened < 250) return; // claude 가 끝날 때 남은 입력은 버린다
      const s = chunk.toString('utf8');
      if (tty) {
        if (/[\r\n]/.test(s)) done('enter');
        else if (/q/i.test(s)) done('q');
        return; // Ctrl+C(\x03) 등은 무시
      }
      buf += s;
      const i = buf.indexOf('\n');
      if (i >= 0) done(/^\s*q/i.test(buf.slice(0, i)) ? 'q' : 'enter');
    };
    if (tty) stdin.setRawMode(true);
    stdin.on('data', onData);
    stdin.resume();
  });
}

/** 강제로 끝난 TUI 가 남긴 것을 지운다 (콘솔 입력 모드는 raw 를 켰다 꺼서 보통으로 되돌린다) · 탭 제목은 슬롯 이름으로 */
function resetTerminal(title) {
  if (process.stdout.isTTY) process.stdout.write(`${RESET}${ESC}]0;${title}\x07`);
  if (process.stdin.isTTY) {
    try {
      process.stdin.setRawMode(true);
      process.stdin.setRawMode(false);
    } catch {
      // 콘솔이 없으면 무시
    }
  }
}

/** claude 를 같은 콘솔에서 실행하고 끝날 때까지 기다린다. onSpawn(pid) 은 뜨자마자 한 번
 *  환경 변수: 세션 전용 변수는 빼고 (lib/env.js) · PATH 는 띄울 때마다 최신으로 (win/env-path.js — 이 래퍼가 뜬 뒤 설치한 도구도 보이게) */
async function runClaude(plan, onSpawn) {
  // .cmd · .bat · .ps1 은 셸 없이 못 띄운다 — 띄우지 않고 까닭을 남긴다 (전에는 「EINVAL」 한 마디 · 확장자 없는 값은 Windows 가 .exe 를 찾아 그대로)
  if (isScriptPath(plan.claudePath)) return { code: -1, ms: 0, error: 'claudePath 는 claude.exe 경로 (.cmd · .bat · .ps1 안 됨)' };
  const base = await withFreshPath(cleanEnv(process.env));
  // 탭 제목은 계획이 정한다 (설정 tabTitle) — 물려받은 값은 뺀다 (WT 는 wt.exe 를 부른 쪽의 환경 변수를 새 탭에 넘긴다 · FINDINGS 10.16)
  for (const k of Object.keys(base)) if (/^CLAUDE_CODE_DISABLE_TERMINAL_TITLE$/i.test(k)) delete base[k];
  // effort 환경 변수는 넘기지 않는다 — 있으면 탭 · 데몬이 넣은 /effort 가 무시된다 (2026-12-03 · 그 값은 계획이 --effort 로 넘긴다 · claude/launchspec.js effortOf)
  for (const k of Object.keys(base)) if (/^CLAUDE_CODE_EFFORT_LEVEL$/i.test(k)) delete base[k];
  // 자동 압축 · 쉴 때 압축은 폴더 설정 파일로 (떠 있는 동안 바꿀 수 있게 · claude/local-settings.js) — 못 쓰면 알리고 그대로 띄운다
  if (plan.local && plan.cwd) {
    try {
      writeLocal(plan.cwd, plan.local);
    } catch (e) {
      console.error(`  자동 압축 설정을 못 씀 (.claude/settings.local.json · ${e.code || 'error'})`);
    }
  }
  return new Promise((resolve) => {
    const t0 = Date.now();
    let child;
    // 계획이 정한 환경 변수는 정해 둔 것만 받는다 (탭 제목 · claude/launchspec.js launchEnv)
    const extra = {};
    if (plan.env && plan.env.CLAUDE_CODE_DISABLE_TERMINAL_TITLE === '1') extra.CLAUDE_CODE_DISABLE_TERMINAL_TITLE = '1'; // 설정 tabTitle: slot — 탭 이름을 슬롯 이름으로 둔다
    try {
      child = spawn(plan.claudePath, plan.args, { cwd: plan.cwd, stdio: 'inherit', env: { ...base, ...extra }, windowsHide: false });
    } catch (e) {
      resolve({ code: -1, ms: 0, error: e.code || String(e) });
      return;
    }
    if (child.pid) onSpawn(child.pid);
    child.once('error', (e) => resolve({ code: -1, ms: Date.now() - t0, error: e.code || String(e) }));
    child.once('exit', (code, signal) => resolve({ code: code === null ? -1 : code, signal, ms: Date.now() - t0 }));
  });
}

async function main() {
  if (process.argv.includes('--tidy')) {
    // 데몬이 쓰는 되돌리기와 같은 것 (셸 = 이 프로그램의 부모 · 같은 콘솔) — 여기서 stdin 의 raw 를 켰다 끄는 것으로는 안 된다: node 는 끝날 때 뜰 때의 모드(claude 가 남긴 것)를 되살린다
    await resetConsole(process.ppid).catch(() => {});
    process.exitCode = 0;
    return;
  }
  const slotId = arg('--slot');
  if (!slotId || !/^[A-Za-z0-9_-]{1,40}$/.test(slotId)) {
    say('사용: node bin/tab.js --slot <id> --config <설정 파일>');
    process.exitCode = 2;
    return;
  }
  const cfg = loadConfig(resolveConfigPath());
  const ask = async (route, body, timeoutMs) => {
    const token = readToken(cfg.dataDir);
    if (!token) throw new Error('no token');
    // 셸 탭: 이 프로그램의 부모가 그 탭의 셸이다 — 데몬이 탭이 살아 있는지 · 손으로 띄운 claude 의 부모인지 이것으로 알아본다
    return post(cfg, token, route, { slot: slotId, wrapperPid: process.pid, ...(SHELL ? { shellPid: process.ppid } : {}), ...body }, timeoutMs);
  };
  const report = (body, timeoutMs) => ask('/internal/report', body, timeoutMs).catch(() => null);
  const reportExit = (body) => report(body, EXIT_REPORT_MS); // claude · 이 프로그램이 끝날 때 (기다리는 동안 프롬프트가 안 돌아온다)

  let phase = SHELL && arg('--phase') === 'manual' ? 'manual' : 'start'; // 셸 탭: 탭이 열리고 처음 = start · 그 뒤 claude 를 친 것 = manual
  let detached = false;
  let lastCwd = process.cwd(); // WT 의 -d = 슬롯 폴더
  let title = slotId; // 탭 제목 · 안내 글: 데몬이 준 슬롯 이름 (처음엔 id)
  for (;;) {
    let plan = null;
    if (!detached) {
      try {
        plan = await ask('/internal/launch', { phase }, phase === 'exit' ? EXIT_ASK_MS : undefined);
      } catch {
        plan = planAlone(cfg, slotId, phase);
        if (plan.action === 'run') note(`${plan.title || title} · 데몬 없음 · 혼자 띄움`);
      }
    } else plan = phase === 'exit' ? { action: 'prompt' } : { action: 'run', claudePath: cfg.claudePath, args: [...cfg.claudePrefixArgs, '--continue'], cwd: lastCwd };
    if (plan.cwd) lastCwd = plan.cwd;
    if (typeof plan.title === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(plan.title)) title = plan.title;

    if (plan.action === 'stop') {
      await reportExit({ event: 'wrapper-exit' });
      return quit(SHELL ? EXIT_CLOSE : 0); // 탭이 닫힌다 (셸 탭: 셸이 이 코드를 보고 끝난다 · 래퍼 탭: closeOnExit 기본값 — 정상 종료면 닫힘)
    }
    if (plan.action === 'detach') {
      // 셸 탭: 목록에서 빠짐 → 셸에 알리고 끝난다 (그 탭은 그때부터 보통 탭 · bin/tab.ps1)
      if (SHELL) return quit(phase === 'exit' ? EXIT_DETACHED : EXIT_UNMANAGED);
      detached = true; // 목록에서 빠짐: 더는 데몬에 묻지 않고 일반 탭처럼
      say(`[csm] ${title} · 관리 끝`);
      plan = { action: 'prompt' };
    }
    if (plan.action === 'prompt' && SHELL) {
      // 셸 탭: 사용자가 끝냈거나 오류로 끝남 → 이 프로그램도 끝나 평소 프롬프트로 돌아간다 (다시 띄우려면 claude)
      await reportExit({ event: 'wrapper-exit' });
      return quit(0);
    }
    if (plan.action === 'prompt') {
      say('');
      say('세션 종료됨 — Enter: 다시 시작 / q: 탭 닫기');
      const k = await waitKey(detached ? null : () => ask('/internal/launch', { phase: 'poll' }));
      if (k === 'q') {
        if (!detached) await reportExit({ event: 'wrapper-exit' });
        return quit(0);
      }
      if (k && typeof k === 'object') {
        // 기다리는 동안 데몬이 준 계획 (재시작 · 종료 의도)
        if (k.action === 'stop') {
          await reportExit({ event: 'wrapper-exit' });
          return quit(0);
        }
        plan = k;
        if (plan.cwd) lastCwd = plan.cwd;
        if (typeof plan.title === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(plan.title)) title = plan.title;
      } else {
        phase = 'manual';
        continue;
      }
    }
    if (plan.action !== 'run') {
      phase = 'exit';
      continue;
    }
    // 래퍼 탭은 무엇으로 띄우는지 한 줄 남긴다 · 셸 탭은 조용히 (보통 터미널에서 claude 를 친 것처럼)
    if (plan.spec && !SHELL) say(`[csm] ${title} · ${launchText(plan.spec, plan.firstInput)}`);
    // 셸 탭에서 막 뜬 것이면 먼저 화면을 정리한다 (손으로 띄운 claude 를 데몬이 끈 뒤일 수 있다 — 그때는 정리해 줄 래퍼가 없었다)
    if (SHELL && phase !== 'exit') resetTerminal(title);
    const r = await runClaude(plan, (pid) => {
      if (!detached) report({ event: 'claude-start', claudePid: pid, launchId: plan.launchId });
    });
    resetTerminal(title);
    if (r.error) note(`claude 실행 실패: ${r.error}`);
    if (!detached) await reportExit({ event: 'claude-exit', code: r.code, ms: r.ms, launchId: plan.launchId });
    phase = 'exit';
  }
}

main().catch((e) => {
  note(`오류: ${e && e.message ? e.message : e}`);
  quit(1);
});
