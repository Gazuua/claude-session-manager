'use strict';
/* PC 트레이 (SPEC 14.7 · Phase 9): /healthz?tray=1 요약(민감한 것 없음) · /internal/quit (토큰 · 응답 뒤 끄기) · 데몬 멈춤 폰 알림 판단 ·
 * bin/tray.ps1 은 프로세스를 끄지 않는다 · 메뉴 줄 아이콘 · 알림 영역 아이콘이 있다 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { buildConfig } = require('../src/config.js');
const { createServer } = require('../src/server/http.js');
const { makeApi } = require('../src/server/api.js');
const { makeVapidKeys } = require('../src/lib/webpush.js');
const { plan } = require('../bin/push-send.js');

const PORT = 18796;
const ROOT = path.join(__dirname, '..');
// 트레이는 나눠 있다: bin/tray.ps1 (흐름) · bin/tray/*.ps1 (점 소싱) · bin/tray/*.cs (C#) — 글자 검사는 모두 합친 것에서
const TRAY_DIR = path.join(ROOT, 'bin', 'tray');
const trayParts = () => [path.join(ROOT, 'bin', 'tray.ps1'), ...fs.readdirSync(TRAY_DIR).filter((f) => /\.(ps1|cs)$/.test(f)).map((f) => path.join(TRAY_DIR, f))];
const traySrc = () => trayParts().map((f) => fs.readFileSync(f, 'utf8')).join('\n');

function request(p, { method = 'GET', headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port: PORT, path: p, method, headers: { host: `127.0.0.1:${PORT}`, ...headers } }, (res) => {
      let s = '';
      res.on('data', (d) => (s += d));
      res.on('end', () => resolve({ status: res.statusCode, type: res.headers['content-type'], text: s }));
    });
    r.on('error', reject);
    r.end(body);
  });
}

const SNAP = {
  now: 1795838400000 - 3600e3,
  daemon: { version: '1.2.3', dryRun: false },
  mode: { mode: 'opus', fableBlockedUntil: 1795838400000 },
  modelNames: { fable: 'Fable 5.2', opus: 'Opus 5.5', sonnet: 'Sonnet 5.5' },
  counts: { ask: 1, busy: 2, shell: 0 },
  login: { level: 'soon' },
  slots: [
    { id: 'wt1', title: 'secret-project', dir: 'C:\\Users\\me\\.workspace\\secret', rc: 'https://claude.ai/code/session_abc' },
    { id: 'wt2', title: 'b', dir: 'b' },
  ],
};

test('/healthz: 그냥 부르면 ok 글자 (반영 스크립트) · ?tray=1 이면 짧은 요약 — 이름 · 경로 · 세션 ID 는 없다 · /internal/quit 는 토큰 · 응답 뒤에 끈다', async (t) => {
  const cfg = buildConfig({ port: PORT, allowedHosts: [`127.0.0.1:${PORT}`], allowLocalUi: true, dryRun: true });
  const quits = [];
  const api = makeApi({ cfg, monitor: { snap: SNAP }, events: { read: () => [] }, getSlots: () => [], token: 'x'.repeat(64), quit: (why) => quits.push(why) });
  const server = createServer({ cfg, api });
  await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));

  const plain = await request('/healthz');
  assert.deepEqual([plain.status, plain.text], [200, 'ok']);
  const tray = await request('/healthz?tray=1');
  assert.match(tray.type, /json/);
  const h = JSON.parse(tray.text);
  assert.deepEqual(h, { ok: true, version: '1.2.3', dryRun: false, mode: 'opus', modeName: 'Opus 5.5', returnAt: 1795838400000, slots: 2, ask: 1, busy: 2, shell: 0, login: 'soon' });
  assert.ok(!/secret|session_|workspace|wt1/.test(tray.text), '이름 · 경로 · 세션 ID 없음');
  const back = (o) => makeApi({ cfg, monitor: { snap: { ...SNAP, ...o } }, events: { read: () => [] }, getSlots: () => [], token: 'x' }).health().returnAt;
  assert.equal(back({ now: 1795838400000 }), null, '지난 복귀 시각은 주지 않는다 (자동 전환을 끄고 다른 모델로 두면 남아 있다 · 2026-12-30)');
  assert.equal(back({ mode: { mode: 'opus', fableBlockedUntil: null } }), null);
  assert.equal(back({ mode: { mode: 'fable', fableBlockedUntil: 1795838400000 } }), null);

  assert.equal((await request('/internal/quit', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 403, '토큰 없음');
  assert.equal((await request('/internal/quit', { method: 'POST', headers: { 'content-type': 'application/json', 'x-csm-token': 'x'.repeat(64), 'tailscale-user-login': 'me@github' }, body: '{}' })).status, 403, '밖에서 온 요청');
  assert.deepEqual(quits, []);
  const r = await request('/internal/quit', { method: 'POST', headers: { 'content-type': 'application/json', 'x-csm-token': 'x'.repeat(64) }, body: '{}' });
  assert.deepEqual([r.status, JSON.parse(r.text)], [200, { ok: true }]);
  assert.deepEqual(quits, [], '응답을 먼저 보낸다');
  await new Promise((res) => setTimeout(res, 150));
  assert.deepEqual(quits, ['트레이']);
});

test('데몬 멈춤 폰 알림 판단 (bin/push-send.js): 기기 · 열쇠가 있어야 · 경고 묶음이 꺼졌거나 조용한 시간이면 안 보냄 · 내용', () => {
  const cfg = buildConfig({});
  const vapid = makeVapidKeys();
  const dev = { id: 'abcdef012345', endpoint: 'https://fcm.googleapis.com/fcm/send/x', keys: { p256dh: `B${'A'.repeat(86)}`, auth: 'AAAAAAAAAAAAAAAAAAAAAA' }, name: 'Android · Chrome' };
  // p256dh 는 65바이트 · 04 로 시작해야 한다 — 진짜 열쇠 모양을 만든다
  const ecdh = require('node:crypto').createECDH('prime256v1');
  ecdh.generateKeys();
  dev.keys.p256dh = ecdh.getPublicKey().toString('base64url');
  const at = Date.parse('2026-11-28T03:07:00Z'); // 12:07 KST
  assert.equal(plan(cfg, null, 'down', at).skip, '알림 설정 없음');
  assert.equal(plan(cfg, { vapid, devices: [] }, 'down', at).skip, '기기 없음');
  assert.equal(plan(cfg, { vapid, devices: [dev], groups: { warn: false } }, 'down', at).skip, '경고 묶음 꺼짐');
  assert.equal(plan(cfg, { vapid, devices: [dev], quiet: { enabled: true, from: 11, to: 13, keep: 'ask' } }, 'down', at).skip, '조용한 시간');
  const p = plan(cfg, { vapid, devices: [dev], quiet: { enabled: true, from: 23, to: 8, keep: 'ask' } }, 'down', at);
  assert.deepEqual([p.payload.title, p.payload.body, p.payload.tag, p.opts.urgency, p.devices.length], ['데몬 멈춤', '12:07 · 세션은 그대로', 'daemon', 'high', 1]);
  assert.equal(plan(cfg, { vapid, devices: [dev] }, 'up', at).payload.title, '데몬 다시 뜸');
});

test('bin/tray.ps1: 프로세스를 끄지 않는다 (데몬 끄기는 /internal/quit) · 메뉴 줄 아이콘 · 알림 영역 아이콘이 있다 · BOM', () => {
  const src = traySrc();
  for (const f of trayParts()) assert.equal(fs.readFileSync(f, 'utf8').charCodeAt(0), 0xfeff, `${path.basename(f)}: UTF-8 BOM (Windows PowerShell 5.1)`);
  assert.ok(!/Stop-Process|taskkill|Stop-ScheduledTask/i.test(src), '프로세스 · 작업을 끄지 않는다');
  assert.match(src, /\/internal\/quit/);
  assert.ok(!/funnel/i.test(src));
  const used = [...src.matchAll(/foreach \(\$n in ('[a-z]+'(?:, '[a-z]+')*)\) \{ \$script:icons/g)][0][1].match(/[a-z]+/g);
  for (const n of used) for (const sz of [16, 20, 24, 32]) assert.ok(fs.existsSync(path.join(ROOT, 'bin', 'tray', `${n}-${sz}.png`)), `bin/tray/${n}-${sz}.png`);
  for (const f of ['csm-tray.ico', 'csm-tray-off.ico']) {
    const b = fs.readFileSync(path.join(ROOT, 'bin', 'tray', f));
    assert.deepEqual([b.readUInt16LE(0), b.readUInt16LE(2), b.readUInt16LE(4)], [0, 1, 7], `${f}: ICO · 크기 일곱`);
  }
  const wsf = fs.readFileSync(path.join(ROOT, 'bin', 'tray.wsf'), 'utf8');
  assert.ok(/^[\x00-\x7f]*$/.test(wsf), 'tray.wsf 는 ASCII 만 (wscript)');
  assert.match(wsf, /bin\\\\tray\.ps1/);
  // .NET 이 CPU 캐시만큼 쓰레기를 쌓아 두지 않게 (163MB → 80MB 쯤 · FINDINGS 10.84) — 트레이가 띄우는 것에는 물려주지 않는다
  assert.match(wsf, /sh\.Environment\("Process"\)\("COMPlus_GCgen0size"\) = "400000";\s+sh\.Environment\("Process"\)\("COMPlus_GCgen0MaxBudget"\) = "400000";\s+sh\.Run\(/);
  assert.match(fs.readFileSync(path.join(ROOT, 'bin', 'tray.ps1'), 'utf8'), /^Remove-Item Env:COMPlus_GCgen0size, Env:COMPlus_GCgen0MaxBudget -ErrorAction SilentlyContinue/m);
});

test('bin/tray.ps1: 나눠 둔 것을 모두 읽는다 — bin/tray/*.ps1 은 점 소싱 (함수 · 변수만) · C# 은 bin/tray/*.cs 를 한 번에 컴파일 (리뷰 2026-12-02)', () => {
  const main = fs.readFileSync(path.join(ROOT, 'bin', 'tray.ps1'), 'utf8');
  assert.match(main, /\$trayDir = Join-Path \$PSScriptRoot 'tray'/);
  const ps = fs.readdirSync(TRAY_DIR).filter((f) => f.endsWith('.ps1'));
  assert.ok(ps.length >= 3);
  for (const f of ps) {
    assert.ok(main.includes(`. (Join-Path $trayDir '${f}')`), `${f} 를 점 소싱한다`);
    // 점 소싱한 파일의 $PSScriptRoot 는 bin/tray 다 · exit 는 tray.ps1 을 끝낸다 — 흐름은 tray.ps1 에만
    const code = fs.readFileSync(path.join(TRAY_DIR, f), 'utf8').replace(/^\s*#.*$/gm, '');
    assert.doesNotMatch(code, /\$PSScriptRoot|\bexit\b/, `${f}: $PSScriptRoot · exit 없음`);
  }
  // 나눠 둔 것을 읽은 뒤에 쓴다 (-Dump · -Do · -Render · 트레이가 모두 같은 함수)
  assert.ok(main.indexOf(". (Join-Path $trayDir 'state.ps1')") < main.indexOf('if ($Dump)'));
  assert.match(main, /Add-Type -ReferencedAssemblies System\.Windows\.Forms, System\.Drawing -LiteralPath \(\[IO\.Directory\]::GetFiles\(\$trayDir, '\*\.cs'\)\)/);
  assert.doesNotMatch(main, /-TypeDefinition/, 'C# 은 .cs 에 (편집기 검사 · 강조를 받게)');
  const cs = fs.readdirSync(TRAY_DIR).filter((f) => f.endsWith('.cs'));
  assert.ok(cs.length >= 4);
  for (const f of cs) {
    const s = fs.readFileSync(path.join(TRAY_DIR, f), 'utf8');
    assert.match(s, /^﻿\/\/ PC 트레이 C# — .+\n\/\/ .*원본: hyper_hq tools\/tray\.ps1 · main 5de5fcc9/, `${f}: 머리에 무엇 · 원본 (CLAUDE.md)`);
    assert.match(s, /\nnamespace CSMTray \{\n/);
  }
});

test('bin/install-task.ps1: 데몬 로그는 설정의 dataDir 에 — 트레이 「로그」 · 반영 스크립트가 보는 곳과 같다 (리뷰 2026-12-02)', (t) => {
  const src = fs.readFileSync(path.join(ROOT, 'bin', 'install-task.ps1'), 'utf8');
  assert.doesNotMatch(src, /Join-Path \$root 'data\\daemon\.log'/, 'data\\ 로 고정하지 않는다');
  assert.match(src, /\$log = Join-Path \$dataDir 'daemon\.log'/);
  assert.match(src, /if \(\$LASTEXITCODE -ne 0 -or -not \$dataDir\) \{ Write-Host "설정을 읽지 못함: \$cfg"; exit 1 \}/);
  assert.match(fs.readFileSync(path.join(ROOT, 'bin', 'tray.ps1'), 'utf8'), /\$Log = Join-Path \$cfg\.dataDir 'daemon\.log'/);
  // 스크립트가 node 에 넘기는 한 줄을 그대로 돌려 본다 (큰따옴표 안에 $ · ` 가 없으니 PowerShell 이 바꾸지 않는다) — 한글 경로도 ASCII 로 와서 그대로
  const js = src.match(/\$js = "([^"]+)"/)[1];
  assert.doesNotMatch(js, /[$`]/);
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'csm-it-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const cfgFile = path.join(dir, 'config.json');
  fs.writeFileSync(cfgFile, JSON.stringify({ dataDir: path.join(dir, '자료') }));
  const r = require('node:child_process').spawnSync(process.execPath, ['-e', js, path.join(ROOT, 'src', 'config.js'), cfgFile], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout.trim(), /^"[\x20-\x7e]+"$/, 'ASCII 만 (관리자 콘솔의 코드 페이지와 상관없이)');
  assert.equal(JSON.parse(r.stdout), require('../src/config.js').loadConfig(cfgFile).dataDir);
});

test('bin/install-task.ps1 -OldName: 이름 하나만 — 여러 작업에 걸리는 글자 · 이 스크립트가 등록하는 작업 · 건드리지 않는 작업은 거절 (FINDINGS 10.80)', () => {
  const { spawnSync } = require('node:child_process');
  const { POWERSHELL, ps51Env } = require('../src/win/proc.js');
  const run = (...a) => spawnSync(POWERSHELL, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(ROOT, 'bin', 'install-task.ps1'), '-DryRun', '-DisableOld', ...a], { windowsHide: true, env: ps51Env() }).status;
  assert.equal(run('-OldName', 'csm-test-no-such-task'), 0, '없는 작업은 그대로 끝');
  for (const bad of ['csm-*', 'a[b]', '\\csm-x', ' ', 'claude-session-manager', 'Claude-Session-Manager-Tray', 'hyper_hq']) assert.equal(run('-OldName', bad), 1, bad);
});

test('bin/tray.ps1: 5초마다 도는 길은 화면 스레드를 막지 않는다 — 작업 유무는 COM 으로 가끔 · Tailscale 은 30초마다 · 알림 가져오기는 기다리지 않음 (리뷰 2026-12-02)', () => {
  const src = traySrc().replace(/\r\n/g, '\n');
  const body = (name) => {
    const i = src.indexOf(`function ${name} {`);
    assert.ok(i > 0, name);
    return src.slice(i, src.indexOf('\n}\n', i));
  };
  // 작업 유무: Get-ScheduledTask(WMI · 0.4초)가 아니라 작업 스케줄러 COM · 상태를 만들 때마다 재지 않는다
  assert.match(body('Test-Task'), /New-Object -ComObject Schedule\.Service/);
  assert.doesNotMatch(body('Test-Task'), /Get-ScheduledTask/);
  assert.match(src, /function New-State\(\$h, \$ts\) \{\s*if \(\$null -eq \$script:task\) \{ Update-Task \}/);
  assert.match(src, /task = \$script:task;/);
  assert.doesNotMatch(body('Step-Probe'), /Test-Task|Update-Task|Get-ScheduledTask/, '5초마다 재지 않는다');
  assert.match(src, /\$menu\.add_Opening\(\{[^\n]*Update-Task; Request-Fresh;/);
  assert.match(src, /if \(-not \$script:act\) \{ Update-Task; \$script:next = Get-Date \}/);
  // Tailscale: 30초마다 · 메뉴를 열면 다음 틱에 — 안 잰 번은 지난 값
  const probe = body('Step-Probe');
  assert.match(src, /\$TS_EVERY = 30\b/);
  assert.match(probe, /\$withTs = \(Get-Date\) -ge \$script:tsNext/);
  assert.match(probe, /ts = \$\(if \(\$withTs\) \{ Start-TsProbe \} else \{ \$null \}\)/);
  assert.match(probe, /\$ts = if \(\$p\.withTs\) \{ Read-Ts \(Stop-TsProbe \$p\.ts\) \} else \{ \[bool\]\$script:st\.ts \}/);
  assert.match(body('Request-Fresh'), /\$script:tsNext = Get-Date/);
  // 알림 가져오기 (로컬 모드): 요청만 걸고 1초 틱에서 끝났는지 본다 — 동기 Invoke-Internal 로 기다리지 않는다
  assert.doesNotMatch(src, /Invoke-Internal \$noticesUrl/);
  assert.match(body('Start-Notices'), /\$script:noteJob = \$http\.SendAsync\(\$req\)/);
  assert.match(body('Step-Notices'), /if \(-not \$j -or -not \$j\.IsCompleted\) \{ return \}/);
  assert.match(probe, /\n  Start-Notices\n/);
  assert.match(src, /Step-Probe\s*try \{ Step-Notices \} catch/);
});

test('bin/tray.ps1: 주 화면의 지금 배율로 직접 그린다 (늘린 그림이 아니다 · FINDINGS 10.62) · 배율이 바뀌면 알림 창 · 메뉴를 다시 맞춘다', () => {
  const src = traySrc();
  // 프로세스 = 화면마다 (per-monitor v2 먼저) · 이 스레드도 — 시스템 배율(-2)만이면 뜰 때 배율로 굳고 Windows 가 늘린다
  assert.match(src, /foreach \(int v in new int\[\] \{ -4, -3, -2 \}\) if \(SetProcessDpiAwarenessContext\(new IntPtr\(v\)\)\) break;/);
  assert.match(src, /SetThreadDpiAwarenessContext\(new IntPtr\(-4\)\)/);
  // 배율 = 주 화면의 지금 값 · 뜰 때 값(Graphics.DpiX)은 못 읽을 때만
  const dpi = src.slice(src.indexOf('public static int Dpi()'), src.indexOf('// Windows 11: 둥근 모서리'));
  const now = dpi.indexOf('GetDpiForMonitor(MonitorFromPoint(p, 1), 0, out x, out y)');
  assert.ok(now > 0 && now < dpi.indexOf('g.DpiX'));
  assert.ok(!/\$g0\.DpiX/.test(src), '뜰 때 한 번 읽은 값으로 굳히지 않는다');
  // 알림 창: 새 카드가 올 때 · 떠 있는 동안 1초마다 보고 떠 있는 카드도 다시 그린다
  assert.match(src, /public static void Add\([^)]*\) \{\s*Rescale\(\);/);
  assert.match(src, /static void Tick\(\) \{\s*Rescale\(\);/);
  assert.match(src, /foreach \(Card c in All\(\)\) c\.Rescale\(s\);\s*Layout\(\);/);
  // 메뉴 · 알림 영역 아이콘: 글자는 픽셀로 · 메뉴를 열 때와 5초마다 본다
  assert.match(src, /\[single\]\(10 \* \$now \/ 72\), \[Drawing\.GraphicsUnit\]::Pixel\)/);
  assert.match(src, /\$menu\.add_Opening\(\{ try \{ Sync-Dpi \}/);
  assert.match(src, /try \{ Sync-Dpi \} catch \{ Write-Err "배율: \$_" \}\s*Update-Ui\s*\}/);
  assert.ok(!/\$Dpi\b/.test(src.replace(/\$dpi\b/g, '')), '인자 이름은 변수 $dpi 와 겹치지 않게 (PowerShell 은 대소문자를 안 가린다)');
});

test('bin/tray.ps1: 알림 창 글자는 크게 그려 줄인다 (브라우저처럼 · FINDINGS 10.63) — 가로는 부화소까지 · Windows 설정을 따른다', () => {
  const src = traySrc();
  assert.match(src, /public const int K = 6;/, '부화소 셋으로 나뉘는 배수');
  // 글꼴 · 재기 · 그리기 모두 K배 크기로
  for (const px of [15, 14, 12]) assert.match(src, new RegExp(`\\(int\\)Math\\.Round\\(${px} \\* s\\) \\* Gdi\\.K\\)`), `${px}px 글꼴`);
  assert.match(src, /Gdi\.Lines\(dc, Stack\.FBody, Body, tw \* Gdi\.K, 2\)/);
  assert.match(src, /new Bitmap\(rText\.Width \* Gdi\.K, rText\.Height \* Gdi\.K, /);
  assert.equal(src.split('Big(r').length - 1, 3, '제목 · 시각 · 내용 줄');
  // 줄이기: Windows 의 글자 다듬기 설정대로 (ClearType 켜짐 · 종류 · RGB/BGR) · 붙일 때는 픽셀 그대로
  assert.match(src, /Gdi\.Shrink\(big, rText\.Width, rText\.Height, Gdi\.Lcd\(\)\)/);
  for (const spi of ['0x004A', '0x200A', '0x2012']) assert.ok(src.includes(`SystemParametersInfo(${spi}, 0, out`), spi);
  assert.match(src, /g\.InterpolationMode = InterpolationMode\.NearestNeighbor;\s*g\.DrawImage\(tb, /);
  assert.ok(!/lf\.lfQuality = [56];/.test(src), 'GDI 의 ClearType 은 메모리 그림에서 색 · 굵기가 틀어진다');
  assert.deepEqual(src.match(/Fir = \{ ([\d, ]+) \}/)[1].split(', ').map(Number).reduce((a, b) => a + b, 0), 256, '무게의 합');
});
