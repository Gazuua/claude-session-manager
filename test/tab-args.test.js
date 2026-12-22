'use strict';
/* 셸 탭에서 인자를 붙여 친 claude (bin/tab.ps1 의 claude 함수 · SPEC 10.3 · 리뷰 2026-12-22): 친 그대로 넘어간다 · 터미널 모드 되돌리기 글의 순서
 * 진짜 PowerShell 7 로 함수를 부른다 (창 없이 · claude 는 받은 것을 찍는 가짜 — node 를 claude.exe 로 복사) */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { RESET } = require('../src/lib/term.js');
const { resolveTabShell } = require('../src/win/launcher.js');
const { tmp } = require('./helpers.js');

const PWSH = resolveTabShell({ tabHost: 'shell' });
const TAB_PS1 = path.join(__dirname, '..', 'bin', 'tab.ps1');

test('claude <인자>: -- · 쉼표 · -x:값 · 변수 · 파이프 입력이 친 그대로 — 두 번 계산하면 안 되는 것(괄호 · 리다이렉션)은 한 번만', { skip: !PWSH && 'PowerShell 7 없음', timeout: 60_000 }, (t) => {
  const dir = tmp(t);
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  fs.copyFileSync(process.execPath, path.join(bin, 'claude.exe'), fs.constants.COPYFILE_FICLONE);
  const show = path.join(dir, 'show.js');
  fs.writeFileSync(show, `const a = process.argv.slice(2); if (a[0] === 'in') { let s = ''; process.stdin.on('data', (d) => (s += d)); process.stdin.on('end', () => console.log(JSON.stringify([...a, s.trim()]))); } else console.log(JSON.stringify(a)); if (a[0] === 'bad') process.exitCode = 5;`);
  const script = path.join(dir, 'run.ps1');
  const lines = [
    'claude $show mcp add x -- npx -y foo',
    'claude $show --setting-sources user,project $v',
    "'글' | claude $show in -d:foo -- 'x y'",
    'claude $show $v "c d" ""',
    'claude $show $(Next) a,b',
    'claude $show -- z > $out; Get-Content $out',
    'claude $show bad --; $LASTEXITCODE',
  ];
  fs.writeFileSync(
    script,
    `\ufeff$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$OutputEncoding = [Text.Encoding]::UTF8
. '${TAB_PS1}' -Slot s1 -Config nope -Node '${process.execPath}' -NoStart
$env:PATH = '${bin};' + $env:PATH
$global:show = '${show}'; $global:v = 'a b'; $global:n = 0; $global:out = '${path.join(dir, 'out.txt')}'
function global:Next { $global:n++; "n$($global:n)" }
${lines.join('\n')}
"불린 수 $n"
`,
  );
  const r = spawnSync(PWSH, ['-NoLogo', '-NoProfile', '-File', script], { encoding: 'utf8', windowsHide: true });
  const out = r.stdout.split(/\r?\n/).filter(Boolean);
  assert.deepEqual(out, [
    '["mcp","add","x","--","npx","-y","foo"]',
    '["--setting-sources","user,project","a b"]',
    '["in","-d:foo","--","x y","글"]',
    '["a b","c d",""]',
    '["n1","a","b"]', // 괄호가 있으면 받은 인자로 (쉼표는 전처럼 갈라진다) — 안의 것을 두 번 돌리지 않는다
    '["z"]',
    '["bad","--"]',
    '5',
    '불린 수 1',
  ], r.stderr);
});

test('터미널 모드 되돌리기 글: 커서 자리를 적고 → 스크롤 영역을 풀고 → 대체 화면을 나온다 (다른 차례면 프롬프트가 화면 맨 위로 가 앞의 글을 덮는다)', () => {
  assert.ok(RESET.startsWith('\x1b7\x1b[r\x1b[?1049l'));
  assert.equal(RESET.split('\x1b[r').length, 2, '뒤에서 또 풀지 않는다');
});

test('강제로 끝난 claude 뒤의 정리: 셸 함수가 프롬프트로 돌아가기 전에 부른다 (--tidy → 데몬과 같은 되돌리기) — 콘솔이 없어도 조용히 끝난다', () => {
  const ps1 = fs.readFileSync(TAB_PS1, 'utf8');
  assert.match(ps1, /if \(\$code -and \$t\.Managed\) \{ & \$t\.Node \$t\.TabJs --tidy; \$global:LASTEXITCODE = \$code \}/);
  const r = spawnSync(process.execPath, [path.join(__dirname, '..', 'bin', 'tab.js'), '--tidy'], { encoding: 'utf8', windowsHide: true });
  assert.deepEqual([r.status, r.stdout, r.stderr], [0, '', '']);
});
