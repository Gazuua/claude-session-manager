'use strict';
/* 창과 탭 띄우기 (SPEC 11): wt.exe -w <창 이름> new-tab --title <제목> -d <폴더> <탭의 첫 프로세스> ; new-tab …
 * - 탭의 첫 프로세스 (SPEC 10 · config tabHost)
 *     셸 탭:   <pwsh> -NoLogo -NoExit -File <bin\tab.ps1> -Slot <id> -Config <설정> -Node <node>   — 보통 PowerShell 7 · claude 는 그 안의 명령
 *     래퍼 탭: <node> <bin\tab.js> --slot <id> --config <설정>                                      — 래퍼가 첫 프로세스
 *   셸 탭으로 정했어도 PowerShell 7 이 없으면 래퍼 탭으로 띄운다 (Windows PowerShell 5.1 은 스크립트 실행 정책이 기본으로 막혀 있다 · FINDINGS 10.33)
 * - 슬롯 순서대로 한 번에 띄운다 · ; 는 따로 떨어진 인자로 (WT 의 명령 구분자)
 * - 창 이름이 같으면 그 창에 탭이 붙는다 (끝에) · 없으면 새 창
 * - dry-run 이면 실행하지 않고 할 일만 남긴다 */
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { slotPath } = require('../slots.js');

/** 셸 탭에 쓸 PowerShell 7 — 정해 둔 경로 · 없으면 설치 자리에서 찾는다 → 없으면 null (래퍼 탭으로) */
function resolveTabShell(cfg, { exists = fs.existsSync, env = process.env } = {}) {
  if (cfg.tabHost !== 'shell') return null;
  if (cfg.tabShell) return exists(cfg.tabShell) ? cfg.tabShell : null;
  const found = [env.ProgramFiles, env.ProgramW6432]
    .filter(Boolean)
    .map((d) => path.join(d, 'PowerShell', '7', 'pwsh.exe'))
    .find((p) => exists(p));
  return found || null;
}

function wtArgs(cfg, slots, { nodePath = process.execPath, tabJs = path.join(cfg.root, 'bin', 'tab.js'), tabPs1 = path.join(cfg.root, 'bin', 'tab.ps1'), shell = resolveTabShell(cfg) } = {}) {
  const args = ['-w', cfg.windowName];
  slots.forEach((s, i) => {
    if (i) args.push(';');
    args.push('new-tab', '--title', s.title, '-d', slotPath(cfg, s));
    if (shell) args.push(shell, '-NoLogo', '-NoExit', '-File', tabPs1, '-Slot', s.id, '-Config', cfg.configFile, '-Node', nodePath);
    else args.push(nodePath, tabJs, '--slot', s.id, '--config', cfg.configFile);
  });
  return args;
}

/** 넘기기 전에 다시 본다: ; 가 든 값 · 이상한 제목은 거부 (WT 가 명령을 잘못 나눈다) */
function checkArgs(args) {
  for (const a of args) if (a !== ';' && a.includes(';')) throw new Error(`wt 인자에 ; 가 있음: ${a}`);
}

/** windowsHide 는 false 여야 한다: WT 는 부른 쪽의 창 보이기 값을 새 창에 그대로 써서, true 면 작업 창이 숨겨진 채 뜬다 (FINDINGS 10.11) */
function execFileP(file, args) {
  return new Promise((resolve, reject) => {
    execFile(file, args, { windowsHide: false, timeout: 30000 }, (err, stdout, stderr) => (err ? reject(Object.assign(err, { stderr })) : resolve(stdout)));
  });
}

/** @returns {Promise<{dryRun: boolean, args: string[], host: 'shell'|'wrapper'}>} host = 실제로 띄운 탭 방식 */
async function launchTabs(cfg, slots, { run = execFileP, shell = resolveTabShell(cfg) } = {}) {
  const host = shell ? 'shell' : 'wrapper';
  if (!slots.length) return { dryRun: cfg.dryRun, args: [], host };
  const args = wtArgs(cfg, slots, { shell });
  checkArgs(args);
  if (cfg.dryRun) return { dryRun: true, args, host };
  await run(cfg.wtPath, args);
  return { dryRun: false, args, host };
}

module.exports = { wtArgs, checkArgs, launchTabs, resolveTabShell };
