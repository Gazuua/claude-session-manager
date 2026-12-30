'use strict';
/* 소스 검사: 제품의 안전 장치가 코드에 그대로 있는지 (SPEC 8 · 15 · 수용 기준 A8)
 * - process.kill 은 신호 0(상태 확인)으로만 — Windows 에서는 다른 신호가 곧 TerminateProcess 다
 * - 프로세스 끄기(taskkill · TerminateProcess)는 끄기 모듈 한 곳에만 (종료 대상 확인을 거치는 곳)
 * - 세션 탭 콘솔에 입력 쓰기는 콘솔 입력 모듈 한 곳에만
 * - 셸을 거치는 실행(exec · execSync · shell: true) 없음
 * - .key 파일 · tailscale funnel · 0.0.0.0 바인딩 없음
 * src 아래 폴더까지 모두 본다 (폴더를 나눠도 검사에서 빠지지 않게) */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith('.js') ? [path.join(d, e.name)] : []));
const files = ['src', 'bin']
  .map((d) => path.join(ROOT, d))
  .filter((d) => fs.existsSync(d))
  .flatMap(walk);
const rel = (f) => path.relative(ROOT, f).split(path.sep).join('/');
// 위험한 일을 하는 곳 (여기 말고는 없어야 한다)
const ONLY = { kill: 'src/win/kill.js', exitZero: 'src/win/native/exit-zero.js', input: 'src/win/native/console.js' };
// 주석을 뺀 코드 (설명 글 속 낱말은 세지 않는다)
const code = (f) =>
  fs
    .readFileSync(f, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');

test('검사할 파일이 있다 (하위 폴더까지)', () => {
  assert.ok(files.length >= 20);
  for (const f of Object.values(ONLY)) assert.ok(fs.existsSync(path.join(ROOT, f)), `${f} 가 있어야 한다`);
});

test('process.kill 은 신호 0 으로만', () => {
  for (const f of files) {
    const c = code(f);
    const all = (c.match(/process\.kill\s*\(/g) || []).length;
    const zero = (c.match(/process\.kill\s*\(\s*[\w.]+\s*,\s*0\s*\)/g) || []).length;
    assert.equal(all, zero, `${path.basename(f)}: process.kill 은 (pid, 0) 만`);
  }
});

test('taskkill 은 끄기 모듈에만', () => {
  for (const f of files) {
    if (rel(f) === ONLY.kill) continue;
    assert.ok(!/taskkill/i.test(code(f)), `${rel(f)} 에 taskkill`);
  }
});

test('TerminateProcess(종료 코드 0 · 기존 탭 교체)는 한 모듈에만 — 그것을 시키는 곳은 끄기 모듈뿐', () => {
  for (const f of files) {
    if (rel(f) === ONLY.exitZero) continue;
    assert.ok(!/TerminateProcess/.test(code(f)), `${rel(f)} 에 TerminateProcess`);
    // 명령줄 읽기는 프로세스를 연다 — 읽는 권한으로만 (test/helper.test.js 가 그 권한 하나인 것을 본다)
    if (rel(f) !== 'src/win/native/process.js') assert.ok(!/OpenProcess/.test(code(f)), `${rel(f)} 에 OpenProcess`);
  }
});

test('끄기 · 탭에 쓰기를 시키는 곳: exitZero 는 끄기 모듈 · input · reset 은 콘솔 입력 모듈 (확인을 거치는 곳) — 다른 곳에서 바로 시키지 않는다', () => {
  for (const f of files) {
    const c = code(f);
    assert.equal(/op: 'exitZero'/.test(c), rel(f) === 'src/win/kill.js', `${rel(f)}: exitZero`);
    assert.equal(/op: '(input|reset)'/.test(c), rel(f) === 'src/win/console-input.js', `${rel(f)}: input · reset`);
    if (/native\/(console|exit-zero)\.js/.test(c)) assert.equal(rel(f), 'bin/win-once.js', rel(f));
  }
});

test('PowerShell 로 끄기(Stop-Process)는 워크스페이스 옮기기의 Tortoise 캐시뿐 (사람이 부르는 도구 · 데몬은 쓰지 않는다)', () => {
  for (const f of files) {
    const n = (code(f).match(/Stop-Process/gi) || []).length;
    assert.equal(n, rel(f) === 'bin/move-workspace.js' ? 1 : 0, `${rel(f)} 에 Stop-Process`);
  }
  assert.match(code(path.join(ROOT, 'bin', 'move-workspace.js')), /foreach \(\$p in @\(Get-Process -Name TGitCache, TSVNCache\)\) \{ \$p\.ProcessName\$\{stop \? '; \$p \| Stop-Process -Force' : ''\} \}/);
});

test('세션 탭에 입력 쓰기(WriteConsoleInput · AttachConsole)는 한 모듈에만', () => {
  for (const f of files) {
    if (rel(f) === ONLY.input) continue;
    assert.ok(!/WriteConsoleInput|AttachConsole/.test(code(f)), `${rel(f)} 에 콘솔 입력`);
  }
});

test('셸 탭 스크립트(bin/tab.ps1 · 사용자의 PowerShell 안에서 돈다)는 프로세스를 끄지 않고 · 콘솔에 입력하지 않고 · 바깥과 주고받지 않는다', () => {
  const ps1 = fs.readFileSync(path.join(ROOT, 'bin', 'tab.ps1'), 'utf8').replace(/^\s*#.*$/gm, '');
  assert.ok(ps1.length > 500, '스크립트를 실제로 읽었다');
  for (const bad of [/Stop-Process|taskkill|\.Kill\(|TerminateProcess/i, /WriteConsoleInput|AttachConsole|SendKeys|Add-Type/i, /Invoke-WebRequest|Invoke-RestMethod|Net\.WebClient|Start-Job|Start-Process/i, /Remove-Item\s+(?!function:|-LiteralPath "Env:)|Set-Content|Out-File|Set-ExecutionPolicy/i]) {
    assert.ok(!bad.test(ps1), `bin/tab.ps1 에 ${bad}`);
  }
  // 얹는 것은 정해진 셋뿐: claude 함수 · F24 키 처리 · 처음 한 번 띄우기
  assert.deepEqual([...ps1.matchAll(/^function\s+(\S+)/gm)].map((m) => m[1]), ['global:claude']);
  assert.deepEqual([...ps1.matchAll(/Set-PSReadLineKeyHandler\s+-Chord\s+'([^']+)'/g)].map((m) => m[1]), ['F24']);
});

test('셸을 거치는 실행이 없다', () => {
  for (const f of files) {
    const c = code(f);
    // RegExp 의 .exec( 는 빼고, child_process 의 exec · execSync · shell: true 를 잡는다
    assert.ok(!/(?<![.\w])execSync\s*\(|(?<![.\w])exec\s*\(|shell\s*:\s*true/.test(c), `${path.basename(f)}: exec · shell 금지 (execFile · spawn 만)`);
  }
});

test('.key 파일 · funnel · 0.0.0.0 이 코드에 없다', () => {
  for (const f of files) {
    const c = code(f);
    assert.ok(!/['"`][^'"`\n]*\.key['"`]/.test(c), `${path.basename(f)}: .key 문자열`);
    assert.ok(!/funnel/i.test(c), `${path.basename(f)}: funnel`);
    assert.ok(!/['"`]0\.0\.0\.0['"`]/.test(c), `${path.basename(f)}: 0.0.0.0`);
  }
});

// 화면 코드: web/js 아래 ES 모듈 (빌드 없음) · web 바로 아래 theme.js · icons.js 는 보통 스크립트
const WEB = path.join(ROOT, 'web');
const webModules = walk(path.join(WEB, 'js'));
const webClassic = fs
  .readdirSync(WEB)
  .filter((x) => x.endsWith('.js'))
  .map((x) => path.join(WEB, x));

test('웹 화면 스크립트가 문법 오류 없이 읽힌다 (실행은 하지 않음)', () => {
  const vm = require('node:vm');
  const { spawnSync } = require('node:child_process');
  assert.ok(webModules.length >= 10, '화면 모듈이 있어야 한다');
  for (const f of webClassic) assert.doesNotThrow(() => new vm.Script(fs.readFileSync(f, 'utf8'), { filename: rel(f) }), rel(f));
  // ES 모듈 문법은 node --check 로 (import · export · 모듈 안의 문법 오류)
  for (const f of webModules) {
    const r = spawnSync(process.execPath, ['--check', f], { encoding: 'utf8', windowsHide: true });
    assert.equal(r.status, 0, `${rel(f)}: ${r.stderr}`);
  }
});

test('웹 화면 코드도 직접 색 · 인라인 style 속성을 쓰지 않는다 (DESIGN 2.2 · CSP)', () => {
  for (const f of [...webModules, ...webClassic.filter((x) => !x.endsWith('icons.js')), path.join(WEB, 'app.css'), path.join(WEB, 'index.html')]) {
    const c = fs.readFileSync(f, 'utf8');
    assert.ok(!/#[0-9a-f]{3,8}\b/i.test(c.replace(/href="#[a-z]+"|#\$\{[^}]+\}|location\.hash[^;]*;|'#'|`#\$\{/g, '')), `${rel(f)}: 직접 색`);
    assert.ok(!/\bstyle\s*=\s*["']/i.test(c), `${rel(f)}: style 속성`);
    assert.ok(!/<script>/i.test(c), `${rel(f)}: 인라인 스크립트`);
  }
});

test('화면 문구: 설명 말투(~해요 · ~하세요 · ~습니다 · ~합니다)가 없다 (DESIGN 2.1 · hyper_hq 5장)', () => {
  let total = 0;
  for (const f of webModules) {
    total += fs.readFileSync(f, 'utf8').length;
    // 문자열 안의 한글만 본다 (주석 제외)
    const strings = code(f).match(/(['"`])(?:\\.|(?!\1)[^\\])*\1/g) || [];
    const bad = strings.filter((s) => /[가-힣]/.test(s) && /(해요|세요|습니다|합니다|십시오|해 주세요|됩니다)/.test(s));
    assert.deepEqual(bad, [], rel(f));
  }
  assert.ok(total > 10000, '화면 코드를 실제로 읽었다');
});

/* ───── 시험도 실제 프로세스를 끄거나 실제 탭에 입력하지 않는다 ───── */
const TESTS = fs
  .readdirSync(path.join(ROOT, 'test'))
  .filter((x) => x.endsWith('.js') && x !== path.basename(__filename)) // 이 검사 파일 자신은 빼고
  .map((x) => path.join(ROOT, 'test', x));
/** code 의 at 위치부터 시작하는 { … } 하나 (괄호 짝을 센다) */
const objectAt = (c, at) => {
  let depth = 0;
  for (let i = at; i < c.length; i++) {
    if (c[i] === '{') depth++;
    else if (c[i] === '}' && --depth === 0) return c.slice(at, i + 1);
  }
  return c.slice(at);
};

test('시험은 감시(Monitor)를 test/kit.js 로만 만든다 — 끄기 · 입력 · 띄우기 · 프로세스 조회가 모두 가짜', () => {
  for (const f of TESTS) {
    if (path.basename(f) === 'kit.js') continue;
    assert.ok(!/new Monitor\s*\(/.test(code(f)), `${rel(f)}: new Monitor( 대신 test/kit.js 의 makeMonitor`);
  }
  const { OUTWARD } = require('./kit.js');
  const kit = code(path.join(ROOT, 'test', 'kit.js'));
  const made = objectAt(kit, kit.indexOf('{', kit.indexOf('new Monitor(')));
  for (const k of OUTWARD) assert.match(made, new RegExp(`\\n\\s+${k}: `), `kit.js 가 ${k} 를 가짜로 채워야 한다`);
  // Monitor 가 새 인자를 받게 되면: 바깥과 닿는 것이면 kit 의 OUTWARD 에 · 아니면 아래 목록에 더한다
  let sig = /constructor\(\{([^}]*)\}\)/.exec(code(path.join(ROOT, 'src', 'engine', 'monitor.js')))[1];
  while (/\([^()]*\)/.test(sig)) sig = sig.replace(/\([^()]*\)/g, ''); // 기본값 안의 괄호(쉼표)를 지운다
  const params = sig
    .split(',')
    .map((x) => x.trim().split(/\s*=/)[0])
    .filter(Boolean);
  const inside = new Set(['cfg', 'slots', 'state', 'fresh', 'events', 'liveness', 'now', 'persist', 'version', 'readSession']);
  for (const p of params) assert.ok(OUTWARD.includes(p) || inside.has(p), `Monitor 인자 ${p}: 바깥과 닿으면 test/kit.js OUTWARD 에`);
  assert.ok(params.length >= 15, 'Monitor 인자를 실제로 읽었다');
});

test('시험의 재시작기(Restarter)도 끄기를 가짜로 넘긴다', () => {
  let n = 0;
  for (const f of TESTS) {
    const c = code(f);
    for (let i = c.indexOf('new Restarter('); i !== -1; i = c.indexOf('new Restarter(', i + 1)) {
      const args = objectAt(c, c.indexOf('{', i));
      assert.match(args, /\bkill\s*:/, `${rel(f)}: Restarter 에 kill`);
      n++;
    }
  }
  assert.ok(n >= 3, '시험의 Restarter 를 실제로 찾았다');
});

test('진짜 끄기 함수(killTree · exitZero)를 쥐는 곳은 감시(monitor.js)의 기본값 하나 — 기능 모듈은 감시가 받은 것(killFn · endZeroFn)을 쓴다', () => {
  // 기능 모듈이 기본값으로 진짜 끄기를 쥐면 시험의 가짜 감시(test/kit.js)를 비켜 실제 프로세스를 끌 수 있다
  const once = ['bin/win-once.js', ONLY.exitZero]; // 시킨 것을 하는 쪽 (시키는 곳은 끄기 모듈뿐 — 위 시험)
  const holders = files.filter((f) => rel(f) !== ONLY.kill && !once.includes(rel(f)) && /\b(killTree|exitZero)\b/.test(code(f))).map(rel);
  assert.deepEqual(holders, ['src/engine/monitor.js']);
  assert.match(code(path.join(ROOT, 'src', 'engine', 'monitor.js')), /kill = killTree, endZero = exitZero/, '감시의 기본값 (시험은 test/kit.js 가 가짜로 덮는다)');
});
