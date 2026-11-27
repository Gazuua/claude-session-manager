# 세션 매니저 PC 트레이 (SPEC 14.7 · Phase 9 · 사용자 승인 2026-11-28) — 설치 없이 Windows PowerShell 5.1 WinForms · 창 없음 · 하나만 (뮤텍스)
#   원본: hyper_hq tools/tray.ps1 · main 5de5fcc9 (같은 방식 · 같은 디자인 규칙 — hyper_hq design-system 「PC 트레이」)
#   알림 영역 아이콘: 데몬이 떠 있으면 강조색 · 멈췄으면 회색 (bin/tray/csm-tray.ico · csm-tray-off.ico — tools/make-icons.js)
#     올리면 「세션 매니저 · Opus · 복귀 토 13:00」 / 「세션 매니저 · Fable」 / 「세션 매니저 · 멈춤」
#   오른쪽 클릭 메뉴: 상태(못 누름 · 실행 · 모드 · 세션 · Tailscale) · 열기 · 로그 · 데몬 재시작 · 시작 · 종료 · 아이콘 두 번 누름 = 열기
#   상태: 5초마다 /healthz?tray=1 (모드 · 복귀 시각 · 세션 수만) · Tailscale = tailscale CLI 의 BackendState (못 읽으면 100.64/10 주소가 있는지)
#   로컬 모드(설정 access: local · SPEC 15.1 · Tailscale · 폰을 쓰면 안 되는 PC): Tailscale 줄 · 확인 없음 · 열기 = 127.0.0.1 ·
#     알림(답 대기 · 모드 · 사용량 · 경고 · 데몬 멈춤)을 폰 대신 Windows 알림으로 (데몬에서 /internal/notices 로 가져온다)
#   데몬 끄기는 프로세스를 끄지 않는다 — 내부 API /internal/quit (127.0.0.1 · 내부 토큰)로 데몬이 스스로 끝난다 (세션 · 탭은 그대로)
#   데몬이 떠 있다가 멈추면(세 번 연달아 못 읽음 · 20 ~ 30초 · 트레이가 끈 것이 아니면) 폰 알림 「데몬 멈춤」 · 다시 뜨면 「데몬 다시 뜸」 (bin/push-send.js — 데몬은 멈춰서 못 보낸다)
#
#   powershell -STA -ExecutionPolicy Bypass -File bin\tray.ps1            운영 (config.json · 작업 claude-session-manager) — 로그인할 때
#                                                                          작업 claude-session-manager-tray 가 창 없이 띄운다 (bin\tray.wsf · bin\install-task.ps1)
#   … -Config <연습 설정>                연습 데몬 (시작 = node 로 직접 · 작업 스케줄러는 안 씀 · 운영 설정은 안 됨)
#   … -Dump [-State on,off,ts-off,opus]  메뉴를 글자로 (화면에 안 띄움 · State 가 없으면 지금 상태를 재서)
#   … -Render 파일.png [-State …]        아이콘 · 툴팁 · 메뉴를 그림 한 장으로 (화면에 안 띄움 · State 가 없으면 네 상태를 나란히 · live = 지금 상태)
#   … -Do restart|start|stop             메뉴의 그 동작만 하고 끝 (화면에 안 띄움 · 메뉴와 같은 길 · 연습 데몬 시험용)
#   … -Quit                              떠 있는 트레이를 끔 (이름 붙은 신호 · 1초 안 · 데몬은 그대로) — tray.ps1 을 고친 뒤 다시 띄울 때
# (UTF-8 BOM: Windows PowerShell 5.1 이 한글을 바르게 읽게)
param(
  [string]$Config = '',
  [string]$Task = 'claude-session-manager',
  [switch]$Dump,
  [string]$Render = '',
  [string[]]$State = @(),
  [ValidateSet('', 'restart', 'start', 'stop')][string]$Do = '',
  [switch]$Quit
)
$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch { } # 글자로 내보내는 것(-Dump · -Render · -Do)이 한글 그대로 · 창 없이 뜨면 콘솔이 없다
$repo = Split-Path -Parent $PSScriptRoot
$prodConfig = Join-Path $repo 'config.json'
$cfgPath = if ($Config) { (Resolve-Path $Config).Path } else { $prodConfig }
$practice = $cfgPath -ne $prodConfig
# -File 로 부르면 「on,off」가 글자 하나로 온다
$State = @($State | ForEach-Object { $_ -split ',' } | ForEach-Object { $_.Trim() } | Where-Object { $_ })
foreach ($s in $State) {
  if ($s -notin 'on', 'off', 'ts-off', 'opus', 'live') { Write-Host 'State: on · off · ts-off · opus · live'; exit 1 }
}
$fake = $State.Count -gt 0 -and $State -notcontains 'live'
$paperOnly = ($Dump -or $Render) -and -not $Do -and ($fake -or ($Render -and $State.Count -eq 0))

# 설정 (데몬과 같은 코드로 읽는다 — extends · 기본값 · ~ · 상대 경로 · restart-daemon.ps1 과 같다)
$cfg = $null
if (-not $paperOnly -or -not $Quit) {
  $js = "const c = require(process.argv[1]).loadConfig(process.argv[2]); console.log(JSON.stringify({ port: c.port, dataDir: c.dataDir, hosts: c.allowedHosts, dryRun: c.dryRun, access: c.access }))"
  try { $cfg = (& node -e $js (Join-Path $repo 'src\config.js') $cfgPath) | ConvertFrom-Json } catch { $cfg = $null }
}
if (-not $cfg) {
  if (-not $paperOnly) { Write-Host "설정을 읽지 못함: $cfgPath"; exit 1 }
  $cfg = [pscustomobject]@{ port = 8765; dataDir = (Join-Path $repo 'data'); hosts = @(); dryRun = $false; access = 'tailscale' }
}
$Port = [int]$cfg.port
if ($practice -and $Port -eq 8765) { Write-Host '연습 데몬은 8765 를 쓰지 않는다 (운영)'; exit 1 }
$quitName = "Local\CSM-tray-$Port-quit" # 떠 있는 트레이를 끄는 신호 (트레이가 1초마다 봄)
if ($Quit) {
  try {
    $ev = [Threading.EventWaitHandle]::OpenExisting($quitName)
    [void]$ev.Set()
    $ev.Dispose()
    Write-Output "트레이 끔 ($Port)"
  } catch { Write-Output "떠 있는 트레이 없음 ($Port)" }
  exit 0
}
$local = $cfg.access -eq 'local' # 로컬 모드: Tailscale 을 보지 않는다 · 알림은 이 트레이가 Windows 알림으로
$tailnet = @($cfg.hosts | Where-Object { $_ -notmatch '^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$' })[0]
$openUrl = if ($practice -or $local -or -not $tailnet) { "http://127.0.0.1:$Port/#sessions" } else { "https://$tailnet/#sessions" }
$healthUrl = "http://127.0.0.1:$Port/healthz?tray=1"
$quitUrl = "http://127.0.0.1:$Port/internal/quit"
$noticesUrl = "http://127.0.0.1:$Port/internal/notices"
$Log = Join-Path $cfg.dataDir 'daemon.log'
$errLog = Join-Path $cfg.dataDir 'tray.log'
$node = Get-Command node.exe -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty Source
if (-not $node) { $node = Join-Path $env:ProgramFiles 'nodejs\node.exe' }
$GREEN = '#2f7a4f' # 화면 토큰 --green (라이트)
$RED = '#c4302b' # --red
$KO = [Globalization.CultureInfo]::GetCultureInfo('ko-KR')

function Write-Err($msg) {
  try { Add-Content -LiteralPath $errLog -Value ('[{0}] {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $msg) -Encoding UTF8 } catch { }
}

# ───── 메뉴 모양 (실제 트레이 · -Dump · -Render 가 같이 씀) ─────
# st = @{ up = 데몬 떠 있음; dry = dry-run; mode = 'fable'|'opus'|''; back = 복귀 시각 글자; ses = 세션 줄 글자; ts = Tailscale 켜짐; log = 로그 파일 있음; task = 작업이 있음; busy = 동작 중 }
function Get-Model($st) {
  $run = if (-not $st.up) { '멈춤' } elseif ($st.dry) { '실행 중 · dry-run' } else { '실행 중' }
  $mode = if ($st.mode -eq 'opus') { $(if ($st.back) { "Opus · 복귀 $($st.back)" } else { 'Opus' }) } else { 'Fable' }
  $canStart = $practice -or $st.task
  @(
    [pscustomobject]@{ id = 'run'; dot = $(if ($st.up) { 'green' } else { 'red' }); icon = ''; text = $run; on = $true; status = $true; vis = $true }
    [pscustomobject]@{ id = 'mode'; dot = ''; icon = 'sync'; text = $mode; on = $true; status = $true; vis = [bool]($st.up -and $st.mode) }
    [pscustomobject]@{ id = 'ses'; dot = ''; icon = 'list'; text = $(if ($st.ses) { $st.ses } else { '세션' }); on = $true; status = $true; vis = [bool]($st.up -and $st.ses) }
    [pscustomobject]@{ id = 'ts'; dot = $(if ($st.ts) { 'green' } else { 'red' }); icon = ''; text = $(if ($st.ts) { 'Tailscale 켜짐' } else { 'Tailscale 꺼짐' }); on = $true; status = $true; vis = -not $local }
    [pscustomobject]@{ id = '-' }
    [pscustomobject]@{ id = 'open'; dot = ''; icon = 'home'; text = '열기'; on = [bool]$st.up; status = $false; vis = $true }
    [pscustomobject]@{ id = 'log'; dot = ''; icon = 'clock'; text = '로그'; on = [bool]$st.log; status = $false; vis = $true }
    [pscustomobject]@{ id = '-' }
    [pscustomobject]@{ id = 'restart'; dot = ''; icon = 'refresh'; text = '데몬 재시작'; on = [bool]$st.up -and $canStart -and (-not $st.busy); status = $false; vis = $true }
    [pscustomobject]@{ id = 'start'; dot = ''; icon = 'play'; text = '데몬 시작'; on = (-not $st.up) -and $canStart -and (-not $st.busy); status = $false; vis = $true }
    [pscustomobject]@{ id = 'stop'; dot = ''; icon = 'power'; text = '데몬 종료'; on = [bool]$st.up -and (-not $st.busy); status = $false; vis = $true }
  )
}
function Get-Tip($st) {
  if (-not $st.up) { return '세션 매니저 · 멈춤' }
  if ($st.mode -eq 'opus') { return $(if ($st.backShort) { "세션 매니저 · Opus · 복귀 $($st.backShort)" } else { '세션 매니저 · Opus' }) }
  '세션 매니저 · Fable'
}
function Get-Fake($name) {
  $base = @{ up = $true; dry = $false; mode = 'fable'; back = ''; backShort = ''; ses = '세션 8 · 답 대기 1 · 작업 중 2'; ts = $true; log = $true; task = $true; busy = $false }
  switch ($name) {
    'on' { $base }
    'off' { $base.up = $false; $base.mode = ''; $base.ses = ''; $base }
    'ts-off' { $base.ts = $false; $base }
    'opus' { $base.mode = 'opus'; $base.back = '11-29 (토) 13:00'; $base.backShort = '토 13:00'; $base.ses = '세션 8 · 작업 중 3 · 셸 1'; $base }
  }
}

# ───── 상태 재기 ─────
function Read-Health($text) {
  $none = @{ up = $false; dry = $false; mode = ''; back = ''; backShort = ''; ses = '' }
  if (-not $text) { return $none }
  try { $h = $text | ConvertFrom-Json } catch { return $none }
  if (-not $h.ok) { return $none }
  if ($h.starting) { return @{ up = $true; dry = $false; mode = ''; back = ''; backShort = ''; ses = '' } }
  $back = ''
  $backShort = ''
  if ($h.returnAt) {
    $at = [DateTimeOffset]::FromUnixTimeMilliseconds([int64]$h.returnAt).LocalDateTime
    $back = $at.ToString('MM-dd (ddd) HH:mm', $KO)
    $backShort = $at.ToString('ddd HH:mm', $KO)
  }
  $parts = @("세션 $($h.slots)")
  if ($h.ask) { $parts += "답 대기 $($h.ask)" }
  if ($h.busy) { $parts += "작업 중 $($h.busy)" }
  if ($h.shell) { $parts += "셸 $($h.shell)" }
  @{ up = $true; dry = [bool]$h.dryRun; mode = [string]$h.mode; back = $back; backShort = $backShort; ses = ($parts -join ' · ') }
}
$tsExe = @((Get-Command tailscale.exe -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty Source), (Join-Path $env:ProgramFiles 'Tailscale\tailscale.exe')) |
  Where-Object { $_ -and (Test-Path -LiteralPath $_) } | Select-Object -First 1
function Test-TsAddr {
  foreach ($n in [Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces()) {
    if ($n.OperationalStatus -ne 'Up') { continue }
    foreach ($a in $n.GetIPProperties().UnicastAddresses) {
      $b = $a.Address.GetAddressBytes()
      if ($b.Length -eq 4 -and $b[0] -eq 100 -and $b[1] -ge 64 -and $b[1] -le 127) { return $true }
    }
  }
  $false
}
function Read-Ts($out) {
  if ($local) { return $false }
  if ($out -and $out -match '"BackendState"') {
    try { return (($out | ConvertFrom-Json).BackendState -eq 'Running') } catch { }
  }
  Test-TsAddr
}
function Start-TsProbe {
  if ($local -or -not $tsExe) { return $null } # 로컬 모드는 Tailscale 을 보지 않는다
  $psi = New-Object Diagnostics.ProcessStartInfo($tsExe, 'status --json --peers=false')
  $psi.UseShellExecute = $false
  $psi.CreateNoWindow = $true
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  $psi.StandardOutputEncoding = [Text.Encoding]::UTF8
  try { $p = [Diagnostics.Process]::Start($psi) } catch { return $null }
  @{ p = $p; out = $p.StandardOutput.ReadToEndAsync(); err = $p.StandardError.ReadToEndAsync() }
}
function Stop-TsProbe($t) {
  if (-not $t) { return $null }
  $out = if ($t.out.IsCompleted -and $t.out.Status -eq 'RanToCompletion') { $t.out.Result } else { $null }
  try { if (-not $t.p.HasExited) { $t.p.Kill() } } catch { }
  $t.p.Dispose()
  $out
}
function Get-HealthNow([int]$ms = 2500) {
  try {
    $req = [Net.HttpWebRequest]::Create($healthUrl)
    $req.Timeout = $ms
    $req.Proxy = $null
    $res = $req.GetResponse()
    try { (New-Object IO.StreamReader($res.GetResponseStream(), [Text.Encoding]::UTF8)).ReadToEnd() } finally { $res.Close() }
  } catch { $null }
}
function Test-Task { [bool](Get-ScheduledTask -TaskName $Task -ErrorAction SilentlyContinue) }
function New-State($h, $ts) {
  @{ up = $h.up; dry = $h.dry; mode = $h.mode; back = $h.back; backShort = $h.backShort; ses = $h.ses; ts = $ts; log = (Test-Path -LiteralPath $Log); task = (Test-Task); busy = $false }
}
function Get-StateNow {
  $t = Start-TsProbe
  $h = Read-Health (Get-HealthNow)
  if ($t) { [void]$t.p.WaitForExit(3000) }
  New-State $h (Read-Ts (Stop-TsProbe $t))
}

# ───── 글자로 (-Dump) ─────
function Format-Model($name, $st) {
  $dotName = @{ green = '초록 ●'; red = '빨강 ●' }
  $lines = @("[$name] 아이콘 $(if ($st.up) { 'csm-tray.ico' } else { 'csm-tray-off.ico (회색)' }) · 툴팁 「$(Get-Tip $st)」")
  foreach ($m in (Get-Model $st)) {
    if ($m.id -eq '-') { $lines += '───'; continue }
    if (-not $m.vis) { continue }
    $mark = if ($m.dot) { $dotName[$m.dot] } else { $m.icon }
    $tail = if ($m.status) { '  (못 누름)' } elseif (-not $m.on) { '  (흐림)' } else { '' }
    $lines += "[$mark] $($m.text)$tail"
  }
  $lines -join "`n"
}
if ($Dump) {
  $out = if ($fake) { foreach ($n in $State) { Format-Model $n (Get-Fake $n) } } else { Format-Model "지금 · $Port" (Get-StateNow) }
  Write-Output ($out -join "`n`n")
  exit 0
}

# ───── 동작 (메뉴 · -Do 가 같은 길 · 단계마다 돌아와 화면을 막지 않는다) ─────
function Test-Listen { [bool]([Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners() | Where-Object { $_.Port -eq $Port }) }
function Test-TaskRunning {
  try { (Get-ScheduledTask -TaskName $Task -ErrorAction Stop).State -eq 'Running' } catch { $false }
}
# 내부 API (127.0.0.1 · 내부 토큰 data/internal-token) — POST · JSON · 짧게 기다림 → 응답 글자 (실패하면 $null)
function Invoke-Internal($url, $json, [int]$ms = 3000) {
  $tok = ''
  try { $tok = (Get-Content -LiteralPath (Join-Path $cfg.dataDir 'internal-token') -Raw).Trim() } catch { Write-Err "토큰 없음: $_"; return $null }
  try {
    $req = [Net.HttpWebRequest]::Create($url)
    $req.Method = 'POST'
    $req.Proxy = $null
    $req.Timeout = $ms
    $req.ContentType = 'application/json'
    $req.Headers.Add('x-csm-token', $tok)
    $b = [Text.Encoding]::UTF8.GetBytes($json)
    $req.ContentLength = $b.Length
    $s = $req.GetRequestStream()
    $s.Write($b, 0, $b.Length)
    $s.Close()
    $res = $req.GetResponse()
    try { (New-Object IO.StreamReader($res.GetResponseStream(), [Text.Encoding]::UTF8)).ReadToEnd() } finally { $res.Close() }
  } catch { $null }
}
# 끄기: 데몬에게 끝내라고 한다 — 프로세스를 끄지 않는다 · 세션 · 탭은 그대로
function Invoke-Stop { if ($null -eq (Invoke-Internal $quitUrl '{}')) { Write-Err '끄기 실패' } }
# 시작: 운영 = 작업 claude-session-manager (가장 높은 권한 · 창 없이 · 작업이 하는 그대로) · 연습 = conhost --headless 로 node 직접 (창 없이)
function Invoke-Start {
  if ($practice) {
    # 작업과 같이 conhost --headless 아래에서 — 데몬은 부모가 끝나면 같이 끝난다 (트레이 · -Do 의 PowerShell 이 끝나도 남게)
    $psi = New-Object Diagnostics.ProcessStartInfo('conhost.exe', "--headless `"$node`" `"$(Join-Path $repo 'src\daemon.js')`" --config `"$cfgPath`" --log `"$Log`"")
    $psi.UseShellExecute = $true # 부른 쪽의 입출력 핸들을 물려주지 않는다 (물려주면 -Do 를 파이프로 받은 쪽이 데몬이 끝날 때까지 기다린다)
    $psi.WindowStyle = 'Hidden'
    $psi.WorkingDirectory = $repo
    [void][Diagnostics.Process]::Start($psi)
    return
  }
  try { Start-ScheduledTask -TaskName $Task -ErrorAction Stop } catch { Write-Err "시작 실패: $_" }
}
$script:act = $null
$script:selfStop = $false # 트레이가 끈 것 — 「데몬 멈춤」 알림을 보내지 않는다
function Start-Act($kind) {
  if ($script:act) { return }
  $script:act = @{ kind = $kind; step = $(if ($kind -eq 'start') { 'start' } else { 'stop' }); t0 = Get-Date; t1 = $null }
  if ($script:act.step -eq 'stop') {
    $script:selfStop = $true
    Invoke-Stop
  }
  Step-Act
}
function Step-Act {
  $a = $script:act
  if (-not $a) { return }
  if ($a.step -eq 'stop') {
    $age = ((Get-Date) - $a.t0).TotalSeconds
    if ((Test-Listen) -and $age -lt 25) { return } # 포트가 빌 때까지
    if (-not $practice -and $age -lt 30 -and (Test-TaskRunning)) { return } # 작업이 끝나야 다시 띄울 수 있다 (같은 작업은 하나만)
    if ($a.kind -eq 'stop') { $script:act = $null; return }
    $a.step = 'start'
  }
  if ($a.step -eq 'start') {
    if (-not (Test-Listen)) { Invoke-Start }
    $a.step = 'wait'
    $a.t1 = Get-Date
    return
  }
  if ((Test-Listen) -or ((Get-Date) - $a.t1).TotalSeconds -gt 40) { $script:act = $null }
}
if ($Do) {
  if ($Do -eq 'start' -and (Test-Listen)) { Write-Output "start · 이미 실행 중 ($Port)"; exit 0 }
  if (-not $practice -and $Do -ne 'stop' -and -not (Test-Task)) { Write-Output "작업 없음: $Task (bin\install-task.ps1)"; exit 1 }
  Start-Act $Do
  while ($script:act) {
    Start-Sleep -Milliseconds 400
    Step-Act
  }
  $up = Test-Listen
  Write-Output ('{0} · {1} ({2})' -f $Do, $(if ($up) { '실행 중' } else { '멈춤' }), $Port)
  exit $(if (($Do -eq 'stop') -ne $up) { 0 } else { 1 })
}

# 데몬 멈춤 · 다시 뜸 폰 알림 (bin/push-send.js · 기다리지 않음 · 결과는 tray.log) — 로컬 모드는 보내지 않고 SHOW · SKIP 만 받아 Windows 알림으로
function Send-Push($event) {
  try {
    $psi = New-Object Diagnostics.ProcessStartInfo($node, "`"$(Join-Path $repo 'bin\push-send.js')`" --config `"$cfgPath`" --event $event")
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    $psi.RedirectStandardOutput = $true
    $psi.StandardOutputEncoding = [Text.Encoding]::UTF8
    $psi.WorkingDirectory = $repo
    $p = [Diagnostics.Process]::Start($psi)
    $script:pushProc = @{ p = $p; out = $p.StandardOutput.ReadToEndAsync(); event = $event }
  } catch { Write-Err "폰 알림 실패: $_" }
}

# ───── 화면 (WinForms) ─────
Add-Type -AssemblyName System.Windows.Forms, System.Drawing, System.Net.Http
Add-Type -ReferencedAssemblies System.Windows.Forms, System.Drawing -TypeDefinition @'
using System;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Windows.Forms;
namespace CSMTray {
  // 색 = 디자인 시스템 토큰 (라이트): 바탕 --paper · 올림 --s3 · 테두리 · 구분선 --rule · 글자 --ink · 흐림 --ink4
  public class Colors : ProfessionalColorTable {
    public static readonly Color Paper = ColorTranslator.FromHtml("#ffffff");
    public static readonly Color Hover = ColorTranslator.FromHtml("#ebe9e3");
    public static readonly Color Rule = ColorTranslator.FromHtml("#e7e4dc");
    public static readonly Color Ink = ColorTranslator.FromHtml("#1f1e1c");
    public static readonly Color Dim = ColorTranslator.FromHtml("#918e86");
    public override Color ToolStripDropDownBackground { get { return Paper; } }
    public override Color ImageMarginGradientBegin { get { return Paper; } }
    public override Color ImageMarginGradientMiddle { get { return Paper; } }
    public override Color ImageMarginGradientEnd { get { return Paper; } }
    public override Color MenuBorder { get { return Rule; } }
    public override Color MenuItemBorder { get { return Hover; } }
    public override Color MenuItemSelected { get { return Hover; } }
    public override Color MenuItemSelectedGradientBegin { get { return Hover; } }
    public override Color MenuItemSelectedGradientEnd { get { return Hover; } }
    public override Color SeparatorDark { get { return Rule; } }
    public override Color SeparatorLight { get { return Paper; } }
  }
  public class Renderer : ToolStripProfessionalRenderer {
    public Renderer() : base(new Colors()) { RoundedEdges = false; }
    // 상태 줄(못 누름) · 흐린 줄은 올려도 칠하지 않는다
    protected override void OnRenderMenuItemBackground(ToolStripItemRenderEventArgs e) {
      if ((e.Item.Tag as string) == "status" || !e.Item.Enabled) return;
      base.OnRenderMenuItemBackground(e);
    }
    protected override void OnRenderItemText(ToolStripItemTextRenderEventArgs e) {
      e.TextColor = e.Item.Enabled ? Colors.Ink : Colors.Dim;
      if (!e.Item.Enabled) {
        TextRenderer.DrawText(e.Graphics, e.Text, e.TextFont, e.TextRectangle, Colors.Dim, e.TextFormat);
        return;
      }
      base.OnRenderItemText(e);
    }
  }
  public static class Win {
    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr v);
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr h, int attr, ref int v, int size);
    public static void DpiAware() {
      try { if (SetProcessDpiAwarenessContext(new IntPtr(-2))) return; } catch (EntryPointNotFoundException) { }
      try { SetProcessDPIAware(); } catch { }
    }
    // Windows 11: 둥근 모서리 (떠 있는 메뉴 · 그 밖에서는 아무 일도 안 함)
    public static void Round(IntPtr h) {
      int v = 2;
      try { DwmSetWindowAttribute(h, 33, ref v, 4); } catch { }
    }
    // 아이콘을 알림 영역처럼 그린다 (HICON 그대로 · -Render 용)
    [DllImport("user32.dll")] static extern bool DrawIconEx(IntPtr hdc, int x, int y, IntPtr h, int w, int hh, int step, IntPtr br, int flags);
    public static void DrawIcon(Graphics g, Icon i, int x, int y, int w, int h) {
      IntPtr hdc = g.GetHdc();
      try { DrawIconEx(hdc, x, y, i.Handle, w, h, 0, IntPtr.Zero, 3); } finally { g.ReleaseHdc(hdc); }
    }
  }
}
'@
[CSMTray.Win]::DpiAware()
[Windows.Forms.Application]::EnableVisualStyles()
$g0 = [Drawing.Graphics]::FromHwnd([IntPtr]::Zero)
$dpi = $g0.DpiX
$g0.Dispose()
# 줄 아이콘 크기 = 16 × 배율 에 가장 가까운 것 (같으면 작은 것 · 그 크기의 PNG 를 그대로 — 늘이지 않음)
$want = 16 * $dpi / 96
$sz = 16, 20, 24, 32 | Sort-Object { [Math]::Abs($_ - $want) }, { $_ } | Select-Object -First 1
function Read-Image($path) { [Drawing.Image]::FromStream((New-Object IO.MemoryStream(, [IO.File]::ReadAllBytes($path)))) } # 파일을 잡고 있지 않게
$icons = @{}
foreach ($n in 'home', 'clock', 'refresh', 'play', 'power', 'sync', 'list') { $icons[$n] = Read-Image (Join-Path $PSScriptRoot "tray\$n-$sz.png") }
function New-Dot($hex) {
  $b = New-Object Drawing.Bitmap($sz, $sz)
  $g = [Drawing.Graphics]::FromImage($b)
  $g.SmoothingMode = 'AntiAlias'
  $d = [Math]::Round($sz / 2)
  $o = ($sz - $d) / 2
  $br = New-Object Drawing.SolidBrush([Drawing.ColorTranslator]::FromHtml($hex))
  $g.FillEllipse($br, [single]$o, [single]$o, [single]$d, [single]$d)
  $br.Dispose()
  $g.Dispose()
  $b
}
$dots = @{ green = (New-Dot $GREEN); red = (New-Dot $RED) }
$small = [Windows.Forms.SystemInformation]::SmallIconSize
$icoOnPath = Join-Path $PSScriptRoot 'tray\csm-tray.ico'
$icoOffPath = Join-Path $PSScriptRoot 'tray\csm-tray-off.ico'
$icoOn = New-Object Drawing.Icon($icoOnPath, $small)
$icoOff = New-Object Drawing.Icon($icoOffPath, $small)
$font = New-Object Drawing.Font([Drawing.SystemFonts]::MenuFont.FontFamily, 10)
$pad = [Math]::Round(3 * $dpi / 96)

function New-Menu($model) {
  $menu = New-Object Windows.Forms.ContextMenuStrip
  $menu.Renderer = New-Object CSMTray.Renderer
  $menu.ImageScalingSize = New-Object Drawing.Size($sz, $sz)
  $menu.Font = $font
  $items = @{}
  foreach ($m in $model) {
    if ($m.id -eq '-') { [void]$menu.Items.Add((New-Object Windows.Forms.ToolStripSeparator)); continue }
    $it = New-Object Windows.Forms.ToolStripMenuItem($m.text)
    $it.Name = $m.id
    $it.Image = if ($m.dot) { $dots[$m.dot] } else { $icons[$m.icon] }
    $it.ImageScaling = 'None'
    $it.Enabled = $m.on
    $it.Available = $m.vis
    $it.Padding = New-Object Windows.Forms.Padding(0, $pad, 0, $pad)
    if ($m.status) { $it.Tag = 'status' }
    [void]$menu.Items.Add($it)
    $items[$m.id] = $it
  }
  $menu, $items
}
function Set-Menu($items, $model) {
  foreach ($m in $model) {
    if ($m.id -eq '-') { continue }
    $it = $items[$m.id]
    if ($it.Text -ne $m.text) { $it.Text = $m.text }
    if ($it.Enabled -ne $m.on) { $it.Enabled = $m.on }
    if ($it.Available -ne $m.vis) { $it.Available = $m.vis }
    if ($m.dot -and $it.Image -ne $dots[$m.dot]) { $it.Image = $dots[$m.dot] }
  }
}

# ───── 그림으로 (-Render · 화면에 안 띄움) ─────
if ($Render) {
  $names = if ($State.Count) { $State } else { @('on', 'opus', 'off', 'ts-off') }
  $heads = @{ on = '데몬 켜짐 · Fable'; opus = '데몬 켜짐 · Opus'; off = '데몬 꺼짐'; 'ts-off' = 'Tailscale 꺼짐'; live = "지금 · $Port" }
  $cols = foreach ($n in $names) {
    $st = if ($n -eq 'live') { Get-StateNow } else { Get-Fake $n }
    $menu, $items = New-Menu (Get-Model $st)
    $menu.CreateControl()
    $ms = $menu.GetPreferredSize([Drawing.Size]::Empty)
    $menu.Size = $ms
    $mb = New-Object Drawing.Bitmap($ms.Width, $ms.Height)
    $menu.DrawToBitmap($mb, (New-Object Drawing.Rectangle(0, 0, $ms.Width, $ms.Height)))
    $big = New-Object Drawing.Icon($(if ($st.up) { $icoOnPath } else { $icoOffPath }), 32, 32)
    [pscustomobject]@{ head = $heads[$n]; tip = (Get-Tip $st); ico = $(if ($st.up) { $icoOn } else { $icoOff }); big = $big; menu = $mb }
    $menu.Dispose()
  }
  $gap = [Math]::Round(24 * $dpi / 96)
  $lineH = [Math]::Round(22 * $dpi / 96)
  $top = $lineH * 2 + 32 + $gap
  $W = $gap
  $H = 0
  foreach ($c in $cols) {
    $W += [Math]::Max($c.menu.Width, 260) + $gap
    $H = [Math]::Max($H, $c.menu.Height)
  }
  $H += $top + $gap
  $img = New-Object Drawing.Bitmap([int]$W, [int]$H)
  $g = [Drawing.Graphics]::FromImage($img)
  $g.Clear([Drawing.ColorTranslator]::FromHtml('#faf9f6'))
  $g.TextRenderingHint = 'ClearTypeGridFit'
  $ink = New-Object Drawing.SolidBrush([Drawing.ColorTranslator]::FromHtml('#1f1e1c'))
  $ink3 = New-Object Drawing.SolidBrush([Drawing.ColorTranslator]::FromHtml('#6a6861'))
  $x = $gap
  foreach ($c in $cols) {
    $y = [int]($gap / 2 + $lineH)
    $g.DrawString($c.head, $font, $ink3, [single]$x, [single]($gap / 2))
    [CSMTray.Win]::DrawIcon($g, $c.ico, [int]$x, $y + [int]((32 - $small.Height) / 2), $small.Width, $small.Height)
    [CSMTray.Win]::DrawIcon($g, $c.big, [int]$x + $small.Width + 8, $y, 32, 32)
    $g.DrawString($c.tip, $font, $ink, [single]($x + $small.Width + 48), [single]($y + 8))
    $g.DrawImage($c.menu, [int]$x, [int]$top)
    $x += [Math]::Max($c.menu.Width, 260) + $gap
  }
  $g.Dispose()
  $img.Save($Render, [Drawing.Imaging.ImageFormat]::Png)
  Write-Output "그림: $Render · $([int]$W)×$([int]$H) · 배율 $([Math]::Round($dpi / 96 * 100))% · 줄 아이콘 ${sz}px · 알림 영역 아이콘 $($small.Width)px"
  exit 0
}

# ───── 트레이 (하나만) ─────
$mutex = New-Object Threading.Mutex($false, "Local\CSM-tray-$Port")
try { if (-not $mutex.WaitOne(0)) { exit 0 } } catch [Threading.AbandonedMutexException] { } # 앞의 것이 갑자기 끝났으면 넘겨받음
$quitEv = New-Object Threading.EventWaitHandle($false, 'AutoReset', $quitName)
[Windows.Forms.Application]::SetUnhandledExceptionMode('CatchException')
[Windows.Forms.Application]::add_ThreadException({ Write-Err $_.Exception })

$script:st = Get-StateNow
Write-Err "트레이 시작 ($Port · 데몬 $(if ($script:st.up) { '실행 중' } else { '멈춤' }))"
$menu, $items = New-Menu (Get-Model $script:st)
$ni = New-Object Windows.Forms.NotifyIcon
$ni.ContextMenuStrip = $menu

function Update-Ui {
  $st = $script:st.Clone()
  $st.busy = [bool]$script:act
  Set-Menu $items (Get-Model $st)
  $ico = if ($st.up) { $icoOn } else { $icoOff }
  if ($ni.Icon -ne $ico) { $ni.Icon = $ico }
  $tip = Get-Tip $st
  if ($ni.Text -ne $tip) { $ni.Text = $tip }
}
function Open-Home { if ($script:st.up) { Start-Process $openUrl } }
# Windows 알림 (로컬 모드 · SPEC 15.1): 알림 영역 풍선 = Windows 10 · 11 의 알림 · 누르면 그 화면 (이 PC 의 대시보드 · #탭만)
$script:tipUrl = $openUrl
function Show-Tip($title, $body, $hash) {
  $script:tipUrl = if ($hash -match '^\./#[a-z]+$') { "http://127.0.0.1:$Port/$($hash.Substring(2))" } else { $openUrl }
  $ni.BalloonTipTitle = $title
  $ni.BalloonTipText = $(if ($body) { $body } else { ' ' })
  $ni.BalloonTipIcon = 'None'
  $ni.ShowBalloonTip(10000)
  Write-Err "알림 표시 · $title"
}
$ni.add_BalloonTipClicked({ Start-Process $script:tipUrl })
# 데몬이 쌓아 둔 알림 가져오기 (로컬 모드 · /internal/notices · 처음은 번호만 — 트레이가 뜨기 전 것은 띄우지 않는다) · 여럿이면 가장 새것 + 「외 n개」
$script:noteSeq = $null
function Step-Notices {
  if (-not $local -or -not $script:st.up) { return }
  $body = if ($null -eq $script:noteSeq) { '{}' } else { "{`"since`":$($script:noteSeq)}" }
  $text = Invoke-Internal $noticesUrl $body 1500
  if (-not $text) { return }
  try { $r = $text | ConvertFrom-Json } catch { return }
  $list = @($r.notices)
  # 데몬이 다시 떠서 번호가 처음부터면 지금 번호를 받는다
  if ($null -ne $script:noteSeq -and [int]$r.seq -lt $script:noteSeq) { $script:noteSeq = [int]$r.seq; return }
  $script:noteSeq = [int]$r.seq
  if (-not $list.Count) { return }
  $last = $list[$list.Count - 1]
  $more = if ($list.Count -gt 1) { " · 외 $($list.Count - 1)개" } else { '' }
  Show-Tip $last.title "$($last.body)$more" $last.url
}
$script:clicked = $null
$menu.add_ItemClicked({ $script:clicked = $_.ClickedItem })
$menu.add_Closing({ if ($_.CloseReason -eq 'ItemClicked' -and $script:clicked -and $script:clicked.Tag -eq 'status') { $_.Cancel = $true } }) # 상태 줄은 눌러도 그대로
$menu.add_Opening({ Update-Ui })
$menu.add_Opened({ [CSMTray.Win]::Round($menu.Handle) })
$items['open'].add_Click({ Open-Home })
$items['log'].add_Click({ if (Test-Path -LiteralPath $Log) { Start-Process notepad.exe -ArgumentList "`"$Log`"" } })
foreach ($k in 'restart', 'start', 'stop') {
  $items[$k].add_Click({
      param($s)
      try { Start-Act $s.Name } catch { Write-Err $_ }
      Update-Ui
    })
}
$ni.add_MouseDoubleClick({ if ($_.Button -eq 'Left') { Open-Home } })

# 5초마다 재기 — 기다리지 않는다 (요청 · tailscale 은 따로 돌고 1초마다 끝났는지만 본다)
$handler = New-Object Net.Http.HttpClientHandler
$handler.UseProxy = $false
$http = New-Object Net.Http.HttpClient($handler)
$http.Timeout = [TimeSpan]::FromSeconds(3)
$script:probe = $null
$script:next = (Get-Date).AddSeconds(5)
$script:upSeen = [bool]$script:st.up # 떠 있는 것을 본 뒤에만 「멈춤」을 알린다 (로그인 직후 데몬이 뜨기 전에 알리지 않게)
$script:fails = 0
$script:downSent = $false
$script:pushProc = $null
function Step-Probe {
  $p = $script:probe
  if (-not $p) {
    if ((Get-Date) -lt $script:next) { return }
    $script:probe = @{ h = $http.GetStringAsync($healthUrl); ts = (Start-TsProbe); t0 = Get-Date }
    return
  }
  $done = $p.h.IsCompleted -and ((-not $p.ts) -or $p.ts.out.IsCompleted)
  if (-not $done -and ((Get-Date) - $p.t0).TotalSeconds -lt 6) { return }
  $text = if ($p.h.IsCompleted -and $p.h.Status -eq 'RanToCompletion') { $p.h.Result } else { $null }
  $script:st = New-State (Read-Health $text) (Read-Ts (Stop-TsProbe $p.ts))
  $script:probe = $null
  $script:next = (Get-Date).AddSeconds(5)
  try { Step-Notices } catch { Write-Err "알림 가져오기: $_" }
  # 데몬 멈춤 · 다시 뜸 폰 알림 — 세 번 연달아(20 ~ 30초) 못 읽고 · 트레이가 끈 것이 아니고 · 동작 중이 아닐 때
  if ($script:st.up) {
    if ($script:fails -ge 3) { Write-Err "데몬 다시 뜸 ($Port)" }
    if ($script:downSent) { Send-Push 'up' }
    $script:upSeen = $true
    $script:fails = 0
    $script:downSent = $false
    $script:selfStop = $false
  } else {
    $script:fails++
    if ($script:fails -eq 3) { Write-Err "데몬 응답 없음 · 세 번 연달아 ($Port)$(if ($script:selfStop) { ' · 트레이가 끔' })" }
    if ($script:upSeen -and $script:fails -ge 3 -and -not $script:downSent -and -not $script:selfStop -and -not $script:act) {
      Send-Push 'down'
      $script:downSent = $true
    }
  }
  Update-Ui
}
$timer = New-Object Windows.Forms.Timer
$timer.Interval = 1000
$timer.add_Tick({
    try {
      if ($quitEv.WaitOne(0)) { [Windows.Forms.Application]::Exit(); return } # -Quit (새 트레이로 바꿀 때)
      if ($script:act) {
        Step-Act
        if (-not $script:act) { $script:next = Get-Date } # 동작이 끝나면 바로 다시 잼
        Update-Ui
      }
      Step-Probe
      $pp = $script:pushProc
      if ($pp -and $pp.p.HasExited) {
        $o = if ($pp.out.IsCompleted) { $pp.out.Result.Trim() } else { '' }
        if ($local -and $o -like 'SHOW*') {
          $f = $o -split "`t"
          Show-Tip $f[1] $f[2] './#sessions'
        } else { Write-Err "폰 알림 $($pp.event) · $o" }
        $pp.p.Dispose()
        $script:pushProc = $null
      }
    } catch { Write-Err $_ }
  })
[Windows.Forms.Application]::add_ApplicationExit({ $ni.Visible = $false; $ni.Dispose() })
$menu.CreateControl()
[CSMTray.Win]::Round($menu.Handle)
Update-Ui
$ni.Visible = $true
$timer.Start()
[Windows.Forms.Application]::Run()
