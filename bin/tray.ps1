# 세션 매니저 PC 트레이 (SPEC 14.7 · Phase 9 · 사용자 승인 2026-11-28) — 설치 없이 Windows PowerShell 5.1 WinForms · 창 없음 · 하나만 (뮤텍스)
#   원본: hyper_hq tools/tray.ps1 · main 5de5fcc9 (같은 방식 · 같은 디자인 규칙 — hyper_hq design-system 「PC 트레이」)
#   알림 영역 아이콘: 데몬이 떠 있으면 강조색 · 멈췄으면 회색 (bin/tray/csm-tray.ico · csm-tray-off.ico — tools/make-icons.js)
#     올리면 「세션 매니저 · Opus · 복귀 토 13:00」 / 「세션 매니저 · Fable」 / 「세션 매니저 · 멈춤」
#   오른쪽 클릭 메뉴: 상태(못 누름 · 실행 · 모드 · 세션 · Tailscale) · 열기 · 로그 · 데몬 재시작 · 시작 · 종료 · 아이콘 두 번 누름 = 열기
#     세션 줄에 올리면 세션 목록 (상태 점 · 이름 · 상태) — 누르면 그 세션 탭으로 (SPEC 14.7 · 데몬이 UI Automation 으로 · bin/focus-tab.ps1)
#   알림 창의 답 대기 · 그 세션의 경고를 누르면 그 세션 탭으로 · 못 찾으면 대시보드
#   상태: 5초마다 /healthz?tray=1 (모드 · 복귀 시각 · 세션 수만) · Tailscale = tailscale CLI 의 BackendState (못 읽으면 100.64/10 주소가 있는지 · 30초마다 · 메뉴를 열 때)
#     주기마다 도는 일은 화면 스레드를 막지 않는다 (요청 · tailscale 은 따로 돌고 1초마다 끝났는지만 · 작업 유무는 뜰 때 · 메뉴를 열 때 · 동작 뒤에만)
#   로컬 모드(설정 access: local · SPEC 15.1 · Tailscale · 폰을 쓰면 안 되는 PC): Tailscale 줄 · 확인 없음 · 열기 = 127.0.0.1 ·
#     알림(답 대기 · 모드 · 사용량 · 경고 · 데몬 멈춤)을 폰 대신 알림 창으로 (데몬에서 /internal/notices 로 가져온다)
#     알림 창 = 화면과 같은 디자인의 카드가 슬랙처럼 오른쪽 아래에 미끄러져 들어온다 (Windows 알림은 잘 안 보여서 · 사용자 요청 2026-11-28) — 아래 CSMTray.Stack
#   데몬 끄기는 프로세스를 끄지 않는다 — 내부 API /internal/quit (127.0.0.1 · 내부 토큰)로 데몬이 스스로 끝난다 (세션 · 탭은 그대로)
#   데몬이 떠 있다가 멈추면(세 번 연달아 못 읽음 · 20 ~ 30초 · 트레이가 끈 것이 아니면) 폰 알림 「데몬 멈춤」 · 다시 뜨면 「데몬 다시 뜸」 (bin/push-send.js — 데몬은 멈춰서 못 보낸다)
#
#   powershell -STA -ExecutionPolicy Bypass -File bin\tray.ps1            운영 (config.json · 작업 claude-session-manager) — 로그인할 때
#                                                                          작업 claude-session-manager-tray 가 창 없이 띄운다 (bin\tray.wsf · bin\install-task.ps1)
#   … -Config <연습 설정>                연습 데몬 (시작 = node 로 직접 · 작업 스케줄러는 안 씀 · 운영 설정은 안 됨)
#   … -Dump [-State on,off,ts-off,opus,sonnet]  메뉴를 글자로 (화면에 안 띄움 · State 가 없으면 지금 상태를 재서)
#   … -Render 파일.png [-State …]        아이콘 · 툴팁 · 메뉴를 그림 한 장으로 (화면에 안 띄움 · State 가 없으면 네 상태를 나란히 · live = 지금 상태)
#   … -Render 파일.png -State toast      알림 창 보기 (라이트 · 다크 나란히 · 화면에 안 띄움)
#   … -Render 파일.png … -TestDpi 144    그 배율로 (96 = 100% · 120 = 125% · 144 = 150% — 화면 배율을 바꾸지 않고 본다)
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
  [switch]$Quit,
  [int]$TestDpi = 0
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
  if ($s -notin 'on', 'off', 'ts-off', 'opus', 'sonnet', 'live', 'toast') { Write-Host 'State: on · off · ts-off · opus · sonnet · live · toast'; exit 1 }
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
$local = $cfg.access -eq 'local' # 로컬 모드: Tailscale 을 보지 않는다 · 알림은 이 트레이가 알림 창으로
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
$PEN = '#a9532e' # --pen (세션 목록: 답 대기 · 적용 대기)
$GRAY = '#918e86' # --ink4 (세션 목록: 대기)
$KO = [Globalization.CultureInfo]::GetCultureInfo('ko-KR')

function Write-Err($msg) {
  try { Add-Content -LiteralPath $errLog -Value ('[{0}] {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $msg) -Encoding UTF8 } catch { }
}

# ───── 메뉴 모양 (실제 트레이 · -Dump · -Render 가 같이 씀) ─────
# st = @{ up = 데몬 떠 있음; dry = dry-run; mode = 'fable'|'opus'|'sonnet'|''; back = 복귀 시각 글자; ses = 세션 줄 글자; ts = Tailscale 켜짐; log = 로그 파일 있음; task = 작업이 있음; busy = 동작 중 }
# 모드 이름 (SPEC 7 · 2026-11-28 모드는 fable · opus · sonnet): Fable 이 아니면 그 이름 — 모르는 값은 Fable
#   이름은 데몬이 버전까지 준다 (modeName · 「Fable 5.2」) — 없으면 계열 이름
$MODE_NAME = @{ opus = 'Opus'; sonnet = 'Sonnet' }
function Get-ModeName($st) { if ($st.mode -and $MODE_NAME.ContainsKey([string]$st.mode)) { $(if ($st.modeName) { [string]$st.modeName } else { $MODE_NAME[[string]$st.mode] }) } else { '' } }
function Get-FableName($st) { if ($st.modeName -and $st.mode -eq 'fable') { [string]$st.modeName } else { 'Fable' } }
function Get-Model($st) {
  $run = if (-not $st.up) { '멈춤' } elseif ($st.dry) { '실행 중 · dry-run' } else { '실행 중' }
  $other = Get-ModeName $st
  $mode = if ($other) { $(if ($st.back) { "$other · 복귀 $($st.back)" } else { $other }) } else { Get-FableName $st }
  $canStart = $practice -or $st.task
  @(
    [pscustomobject]@{ id = 'run'; dot = $(if ($st.up) { 'green' } else { 'red' }); icon = ''; text = $run; on = $true; status = $true; vis = $true }
    [pscustomobject]@{ id = 'mode'; dot = ''; icon = 'sync'; text = $mode; on = $true; status = $true; vis = [bool]($st.up -and $st.mode) }
    [pscustomobject]@{ id = 'ses'; dot = ''; icon = 'list'; text = $(if ($st.ses) { $st.ses } else { '세션' }); on = $true; status = $false; vis = [bool]($st.up -and $st.ses) } # 올리면 세션 목록 (Update-Sessions)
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
  $other = Get-ModeName $st
  if ($other) { return $(if ($st.backShort) { "세션 매니저 · $other · 복귀 $($st.backShort)" } else { "세션 매니저 · $other" }) }
  "세션 매니저 · $(Get-FableName $st)"
}
function Get-Fake($name) {
  $base = @{ up = $true; dry = $false; mode = 'fable'; back = ''; backShort = ''; ses = '세션 8 · 답 대기 1 · 작업 중 2'; ts = $true; log = $true; task = $true; busy = $false }
  switch ($name) {
    'on' { $base }
    'off' { $base.up = $false; $base.mode = ''; $base.ses = ''; $base }
    'ts-off' { $base.ts = $false; $base }
    'opus' { $base.mode = 'opus'; $base.back = '11-29 (토) 13:00'; $base.backShort = '토 13:00'; $base.ses = '세션 8 · 작업 중 3 · 셸 1'; $base }
    'sonnet' { $base.mode = 'sonnet'; $base.back = '11-29 (토) 13:00'; $base.backShort = '토 13:00'; $base }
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
  @{ up = $true; dry = [bool]$h.dryRun; mode = [string]$h.mode; modeName = [string]$h.modeName; back = $back; backShort = $backShort; ses = ($parts -join ' · ') }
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
# 작업이 있는가: 작업 스케줄러 COM 으로 (1ms — Get-ScheduledTask 는 WMI 를 거쳐 0.4초씩 화면 스레드를 막았다 · 보통 권한에서도 같은 답 · 리뷰 2026-12-02)
#   거의 바뀌지 않으니 트레이가 뜰 때 · 메뉴를 열 때 · 동작이 끝난 뒤에만 잰다 (Update-Task · 5초마다 재지 않는다)
function Test-Task {
  try {
    $svc = New-Object -ComObject Schedule.Service
    $svc.Connect()
    [void]$svc.GetFolder('\').GetTask($Task)
    $true
  } catch { $false }
}
$script:task = $null
function Update-Task { $script:task = Test-Task }
function New-State($h, $ts) {
  if ($null -eq $script:task) { Update-Task }
  @{ up = $h.up; dry = $h.dry; mode = $h.mode; modeName = $h.modeName; back = $h.back; backShort = $h.backShort; ses = $h.ses; ts = $ts; log = (Test-Path -LiteralPath $Log); task = $script:task; busy = $false }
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

# 데몬 멈춤 · 다시 뜸 폰 알림 (bin/push-send.js · 기다리지 않음 · 결과는 tray.log) — 로컬 모드는 보내지 않고 SHOW · SKIP 만 받아 알림 창으로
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
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using Microsoft.Win32;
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
    [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr v);
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr h, int attr, ref int v, int size);
    [StructLayout(LayoutKind.Sequential)] struct PT { public int X, Y; }
    [DllImport("user32.dll")] static extern IntPtr MonitorFromPoint(PT p, int flags);
    [DllImport("shcore.dll")] static extern int GetDpiForMonitor(IntPtr mon, int type, out uint x, out uint y);
    // 화면마다 (-4 per-monitor v2 → -3 v1 → -2 시스템): 창을 그 화면의 지금 배율로 직접 그린다
    //   시스템(-2)만이면 프로세스가 뜰 때의 배율로 그리고, 그 뒤 배율이 다르면 (화면 설정 · 다른 화면 · 원격) Windows 가 그림째 늘려 흐리다 (FINDINGS 10.62)
    public static void DpiAware() {
      try {
        foreach (int v in new int[] { -4, -3, -2 }) if (SetProcessDpiAwarenessContext(new IntPtr(v))) break;
      } catch (EntryPointNotFoundException) { try { SetProcessDPIAware(); } catch { } }
      // 프로세스 값이 이미 정해져 못 바꿨어도 이 스레드가 만드는 창은 화면마다
      try { if (SetThreadDpiAwarenessContext(new IntPtr(-4)) == IntPtr.Zero) SetThreadDpiAwarenessContext(new IntPtr(-3)); } catch { }
    }
    // 주 화면(알림 영역 · 알림 창이 있는 곳)의 지금 배율 — 뜰 때 값(GetDeviceCaps)이 아니다 · DpiTest = 그 값으로 (-TestDpi · 시험)
    public static int DpiTest;
    public static int Dpi() {
      if (DpiTest > 0) return DpiTest;
      try {
        PT p; p.X = 0; p.Y = 0;
        uint x, y;
        if (GetDpiForMonitor(MonitorFromPoint(p, 1), 0, out x, out y) == 0 && x >= 48) return (int)x; // 1 = 없으면 주 화면 · 0 = 보이는 배율
      } catch { }
      using (Graphics g = Graphics.FromHwnd(IntPtr.Zero)) return (int)Math.Round(g.DpiX);
    }
    // Windows 11: 둥근 모서리 (떠 있는 메뉴 · 그 밖에서는 아무 일도 안 함)
    public static void Round(IntPtr h) {
      int v = 2;
      try { DwmSetWindowAttribute(h, 33, ref v, 4); } catch { }
    }
    // 세션 탭으로 가기 (SPEC 14.7): 방금 눌린 트레이가 다른 프로세스(데몬이 띄운 bin/focus-tab.ps1)에게 앞으로 가져오기를 허락한다 (다음 입력까지)
    [DllImport("user32.dll")] static extern bool AllowSetForegroundWindow(int pid);
    public static bool AllowFg() { try { return AllowSetForegroundWindow(-1); } catch { return false; } }
    // 지금 띄워도 되나 — 전체 화면(2) · D3D 전체 화면(3) · 발표 모드(4) · 스토어 앱 전체 화면(7) 이면 기다린다
    [DllImport("shell32.dll")] static extern int SHQueryUserNotificationState(out int state);
    public static bool CanShow() {
      try {
        int st;
        if (SHQueryUserNotificationState(out st) != 0) return true;
        return st != 2 && st != 3 && st != 4 && st != 7;
      } catch { return true; }
    }
    // 아이콘을 알림 영역처럼 그린다 (HICON 그대로 · -Render 용)
    [DllImport("user32.dll")] static extern bool DrawIconEx(IntPtr hdc, int x, int y, IntPtr h, int w, int hh, int step, IntPtr br, int flags);
    public static void DrawIcon(Graphics g, Icon i, int x, int y, int w, int h) {
      IntPtr hdc = g.GetHdc();
      try { DrawIconEx(hdc, x, y, i.Handle, w, h, 0, IntPtr.Zero, 3); } finally { g.ReleaseHdc(hdc); }
    }
  }
  // ───── 알림 창 (로컬 모드 · SPEC 15.1 · 사용자 요청 2026-11-28) ─────
  //   Windows 알림은 잘 안 보인다 → 화면과 같은 디자인 언어의 카드가 슬랙처럼 오른쪽 아래에 미끄러져 들어온다
  //   카드: 바탕 --float · 테두리 --rule · 모서리 12px · 그림자 --sh-pop (창 하나에 픽셀마다 투명도 · UpdateLayeredWindow)
  //     글꼴 = 화면 글꼴 Pretendard (bin/tray-font.js 가 WOFF2 를 풀어 둔 것 · 없으면 맑은 고딕) — 제목 SemiBold 15 · 내용 14 (두 줄까지) · 시각 12
  //     왼쪽 36px 아이콘 = 화면 선 아이콘 (bin/tray/toast): 답 대기 --pen-soft + --pen · 경고 --red-soft + --red · 그 밖 --s3 + --ink2
  //   올리면 시각 자리에 ✕ · 누르면 그 화면 + 닫힘 · 들어올 때 오른쪽에서 미끄러지며 · 닫힐 때 흐려지며 · 쌓인 것은 부드럽게 자리를 옮긴다
  //   새것이 아래 · 4개까지 · 같은 꼬리표는 바꿔 낌 · 답 대기 · 경고는 닫을 때까지 (답 대기는 답하면 Keep 이 닫음) · 그 밖은 20초 (올려 두면 멈춤)
  //   포커스를 뺏지 않는다 (떠도 · 눌러도) · 맨 위 · 작업 표시줄 · Alt+Tab 에 없음 · 전체 화면 동안은 기다림 (Win.CanShow)
  public class Palette {
    public Color Float, Rule, Ink, Ink2, Ink4, Pen, PenSoft, Red, RedSoft, Neutral, Hover, Bg, Shadow;
    public float Sh1, Sh2; // --sh-pop 두 겹의 진하기
    static Color H(string s) { return ColorTranslator.FromHtml(s); }
    public static bool DarkNow() {
      try {
        object v = Registry.GetValue(@"HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize", "AppsUseLightTheme", 1);
        return v is int && (int)v == 0;
      } catch { return false; }
    }
    public static Palette Of(bool dark) {
      Palette p = new Palette();
      if (dark) {
        p.Float = H("#34322f"); p.Rule = H("#3b3a36"); p.Ink = H("#ecebe6"); p.Ink2 = H("#c4c2ba"); p.Ink4 = H("#77756e");
        p.Pen = H("#e2895c"); p.PenSoft = H("#3e2c22"); p.Red = H("#f07466"); p.RedSoft = H("#3f2422"); p.Neutral = H("#3a3935");
        p.Hover = H("#3a3935"); p.Bg = H("#232220"); p.Shadow = Color.FromArgb(0, 0, 0); p.Sh1 = 0.45f; p.Sh2 = 0.30f;
      } else {
        p.Float = H("#ffffff"); p.Rule = H("#e7e4dc"); p.Ink = H("#1f1e1c"); p.Ink2 = H("#55534d"); p.Ink4 = H("#918e86");
        p.Pen = H("#a9532e"); p.PenSoft = H("#f7ebe4"); p.Red = H("#c4302b"); p.RedSoft = H("#fbe9e7"); p.Neutral = H("#ebe9e3");
        p.Hover = H("#ebe9e3"); p.Bg = H("#faf9f6"); p.Shadow = Color.FromArgb(31, 30, 28); p.Sh1 = 0.12f; p.Sh2 = 0.06f;
      }
      return p;
    }
  }
  // 글자 = GDI 로 K배 크게 그려서 줄인다 (FINDINGS 10.63 — GDI 가 그 크기에 바로 그린 회색조 글자는 획이 뭉개져 브라우저가 그린 같은 글자보다 흐리다)
  //   줄이기 = 세로는 고르게 · 가로는 화면의 부화소(R · G · B)까지 (브라우저 · Windows 의 ClearType 과 같은 방식 — Windows 설정을 따른다 · 꺼져 있으면 회색조)
  //   굵기마다 이름이 붙은 글꼴 — 가변 글꼴의 SemiBold 를 GDI 는 「Pretendard Variable SemiBold」로 본다
  public static class Gdi {
    public const int K = 6; // 한 픽셀을 가로 6 × 세로 6 으로 (부화소 하나에 가로 둘)
    static readonly int[] Fir = { 8, 77, 86, 77, 8 }; // 부화소 다섯에 걸친 무게 (합 256 · 색 번짐을 누른다)
    [DllImport("user32.dll")] static extern bool SystemParametersInfo(uint action, uint p, out uint v, uint f);
    // Windows 의 글자 다듬기 설정: 0 회색조 · 1 ClearType RGB · 2 ClearType BGR
    public static int Lcd() {
      try {
        uint on, type, order;
        if (!SystemParametersInfo(0x004A, 0, out on, 0) || on == 0) return 0;
        if (!SystemParametersInfo(0x200A, 0, out type, 0) || type != 2) return 0;
        if (!SystemParametersInfo(0x2012, 0, out order, 0)) return 1;
        return order == 0 ? 2 : 1;
      } catch { return 0; }
    }
    // K배로 그린 것(24비트 · 폭 w×K · 높이 h×K)을 w × h 로
    public static Bitmap Shrink(Bitmap big, int w, int h, int lcd) {
      Bitmap res = new Bitmap(w, h, System.Drawing.Imaging.PixelFormat.Format24bppRgb);
      int W = w * K, per = K / 3;
      System.Drawing.Imaging.BitmapData sd = big.LockBits(new Rectangle(0, 0, W, h * K), System.Drawing.Imaging.ImageLockMode.ReadOnly, System.Drawing.Imaging.PixelFormat.Format24bppRgb);
      byte[] sb = new byte[sd.Stride * sd.Height];
      Marshal.Copy(sd.Scan0, sb, 0, sb.Length);
      big.UnlockBits(sd);
      System.Drawing.Imaging.BitmapData dd = res.LockBits(new Rectangle(0, 0, w, h), System.Drawing.Imaging.ImageLockMode.WriteOnly, System.Drawing.Imaging.PixelFormat.Format24bppRgb);
      byte[] db = new byte[dd.Stride * h];
      int[] col = new int[W * 3]; // 열마다 K줄의 합 (채널 B · G · R)
      for (int y = 0; y < h; y++) {
        Array.Clear(col, 0, col.Length);
        for (int j = 0; j < K; j++) {
          int row = (y * K + j) * sd.Stride;
          for (int i = 0; i < W * 3; i++) col[i] += sb[row + i];
        }
        for (int x = 0; x < w; x++) for (int c = 0; c < 3; c++) {
          int acc = 0, div;
          if (lcd == 0) {
            for (int q = 0; q < K; q++) acc += col[(x * K + q) * 3 + c];
            div = K * K;
          } else {
            // 이 채널의 부화소 자리 (메모리 순서 c: 0 B · 1 G · 2 R) 를 가운데로 부화소 다섯
            int at = x * K + (lcd == 1 ? 2 - c : c) * per;
            for (int d = -2; d <= 2; d++) for (int q = 0; q < per; q++) {
              int X = at + d * per + q;
              acc += Fir[d + 2] * col[(X < 0 ? 0 : X >= W ? W - 1 : X) * 3 + c];
            }
            div = 256 * per * K;
          }
          db[y * dd.Stride + x * 3 + c] = (byte)((acc + div / 2) / div);
        }
      }
      Marshal.Copy(db, 0, dd.Scan0, db.Length);
      res.UnlockBits(dd);
      return res;
    }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public class LOGFONT {
      public int lfHeight, lfWidth, lfEscapement, lfOrientation, lfWeight;
      public byte lfItalic, lfUnderline, lfStrikeOut, lfCharSet, lfOutPrecision, lfClipPrecision, lfQuality, lfPitchAndFamily;
      [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string lfFaceName;
    }
    [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
    [StructLayout(LayoutKind.Sequential)] public struct SIZE { public int W, H; public SIZE(int w, int h) { W = w; H = h; } }
    [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; public POINT(int x, int y) { X = x; Y = y; } }
    [StructLayout(LayoutKind.Sequential)] public struct BLEND { public byte Op, Flags, Alpha, Format; }
    [DllImport("gdi32.dll", CharSet = CharSet.Unicode)] static extern IntPtr CreateFontIndirect(LOGFONT lf);
    [DllImport("gdi32.dll")] public static extern IntPtr SelectObject(IntPtr dc, IntPtr o);
    [DllImport("gdi32.dll")] public static extern bool DeleteObject(IntPtr o);
    [DllImport("gdi32.dll")] static extern int SetTextColor(IntPtr dc, int c);
    [DllImport("gdi32.dll")] static extern int SetBkMode(IntPtr dc, int m);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int DrawText(IntPtr dc, string s, int n, ref RECT r, uint f);
    [DllImport("gdi32.dll", CharSet = CharSet.Unicode)] static extern bool GetTextExtentExPoint(IntPtr dc, string s, int n, int max, out int fit, int[] dx, out SIZE sz);
    [DllImport("gdi32.dll")] public static extern IntPtr CreateCompatibleDC(IntPtr dc);
    [DllImport("gdi32.dll")] public static extern bool DeleteDC(IntPtr dc);
    [DllImport("user32.dll")] public static extern IntPtr GetDC(IntPtr h);
    [DllImport("user32.dll")] public static extern int ReleaseDC(IntPtr h, IntPtr dc);
    [DllImport("user32.dll")] public static extern bool UpdateLayeredWindow(IntPtr h, IntPtr dst, ref POINT at, ref SIZE size, IntPtr src, ref POINT from, int key, ref BLEND blend, int flags);
    [DllImport("gdi32.dll", CharSet = CharSet.Unicode)] static extern int AddFontResourceEx(string f, uint fl, IntPtr r);
    public static string Face = "Malgun Gothic", FaceBold = "Malgun Gothic";
    public static int WeightBold = 700;
    public static bool Pretendard;
    // 이 프로세스에만 (FR_PRIVATE) — 설치하지 않는다
    public static bool LoadFont(string ttf) {
      try {
        if (string.IsNullOrEmpty(ttf) || !System.IO.File.Exists(ttf) || AddFontResourceEx(ttf, 0x10, IntPtr.Zero) <= 0) return false;
      } catch { return false; }
      Face = "Pretendard Variable"; FaceBold = "Pretendard Variable SemiBold"; WeightBold = 600; Pretendard = true;
      return true;
    }
    public static IntPtr Font(bool bold, int px) {
      LOGFONT lf = new LOGFONT();
      lf.lfHeight = -px; lf.lfWeight = bold ? WeightBold : 400; lf.lfCharSet = 1; lf.lfQuality = 4; lf.lfFaceName = bold ? FaceBold : Face; // 회색조로 크게 (→ Shrink · GDI 의 ClearType 은 메모리 그림에서 글자 색 · 굵기가 틀어진다)
      return CreateFontIndirect(lf);
    }
    public static int Width(IntPtr dc, IntPtr font, string s) {
      if (s.Length == 0) return 0;
      IntPtr old = SelectObject(dc, font);
      int fit; SIZE sz;
      GetTextExtentExPoint(dc, s, s.Length, 0, out fit, null, out sz);
      SelectObject(dc, old);
      return sz.W;
    }
    public static int Fit(IntPtr dc, IntPtr font, string s, int max) {
      IntPtr old = SelectObject(dc, font);
      int fit; SIZE sz;
      GetTextExtentExPoint(dc, s, s.Length, max, out fit, null, out sz);
      SelectObject(dc, old);
      return fit;
    }
    // 한 줄 · 넘치면 … · 세로 가운데
    public static void Draw(IntPtr dc, IntPtr font, string s, Rectangle r, Color c, bool right) {
      IntPtr old = SelectObject(dc, font);
      SetBkMode(dc, 1);
      SetTextColor(dc, c.R | (c.G << 8) | (c.B << 16));
      RECT rc; rc.L = r.Left; rc.T = r.Top; rc.R = r.Right; rc.B = r.Bottom;
      DrawText(dc, s, -1, ref rc, 0x20u | 0x04u | 0x800u | 0x8000u | (right ? 0x02u : 0u)); // SINGLELINE · VCENTER · NOPREFIX · END_ELLIPSIS
      SelectObject(dc, old);
    }
    // 두 줄까지: 띄어쓰기에서 끊고 (없으면 글자에서) 마지막 줄은 …
    public static string[] Lines(IntPtr dc, IntPtr font, string text, int width, int max) {
      List<string> res = new List<string>();
      string rest = (text ?? "").Replace("\r", " ").Replace("\n", " ").Trim();
      while (rest.Length > 0 && res.Count < max) {
        if (res.Count == max - 1) { res.Add(rest); break; }
        int fit = Fit(dc, font, rest, width);
        if (fit >= rest.Length) { res.Add(rest); break; }
        if (fit < 1) fit = 1;
        int sp = rest.LastIndexOf(' ', fit);
        int cut = sp > fit / 2 ? sp : fit;
        res.Add(rest.Substring(0, cut).TrimEnd());
        rest = rest.Substring(cut).TrimStart();
      }
      return res.ToArray();
    }
  }
  public class Card : Form {
    public string Title, Body, Time, Url, Key, IconName, Slot = ""; // Slot: 누르면 그 세션 탭으로 (없으면 주소)
    public int Kind; // 0 그 밖 · 1 답 대기 · 2 경고
    public bool Sticky, Hover, OverX, Leaving, Out;
    public int Remain = Stack.LifeSec;
    public int M; // 그림자 자리 (카드 둘레)
    public Rectangle Box { get; private set; } // 카드 (창 안 · 속성 — Form 은 참조로 마샬링해서 구조체 필드를 밖에서 읽으면 경고)
    readonly Palette pal;
    float s;
    Rectangle rAv, rText, rTitle, rTime, rX;
    Rectangle[] rLines;
    string[] lines;
    Bitmap bmp;
    IntPtr hbmp = IntPtr.Zero;
    // 움직임 (창 왼쪽 위 · 투명도 0 ~ 255)
    public double X, Y, A;
    double fx, fy, fa, tx, ty, ta;
    long t0;
    int dur;
    public bool Moving;
    public event EventHandler Picked; // 카드를 누름 (✕ 밖)
    public event EventHandler Dismissed; // ✕ · 오른쪽 단추
    int P(float v) { return (int)Math.Round(v * s); }
    static Rectangle Big(Rectangle r) { return new Rectangle(r.X * Gdi.K, r.Y * Gdi.K, r.Width * Gdi.K, r.Height * Gdi.K); }
    public Card(string title, string body, string time, string url, string key, int kind, bool sticky, string icon, float scale, Palette p) {
      Title = title ?? ""; Body = body ?? ""; Time = time ?? ""; Url = url ?? ""; Key = key ?? ""; Kind = kind; Sticky = sticky; IconName = icon ?? "bell";
      s = scale; pal = p;
      M = P(40);
      FormBorderStyle = FormBorderStyle.None;
      ShowInTaskbar = false;
      StartPosition = FormStartPosition.Manual;
      AutoScaleMode = AutoScaleMode.None;
      Text = "세션 매니저";
      Cursor = Cursors.Hand;
      Measure();
      Size = new Size(Box.Width + 2 * M, Box.Height + 2 * M);
    }
    // 배율이 바뀜: 다시 재고 다시 그린다 (자리는 Stack.Layout)
    public void Rescale(float scale) {
      s = scale;
      M = P(40);
      Measure();
      Size = new Size(Box.Width + 2 * M, Box.Height + 2 * M);
      if (Out) Redraw();
    }
    void Measure() {
      int W = P(360), pad = P(14), av = P(36), gap = P(12);
      IntPtr dc = Gdi.CreateCompatibleDC(IntPtr.Zero);
      try {
        Stack.Fonts(s);
        int tw = W - pad - av - gap - pad;
        // 글꼴은 K배 크기다 (Gdi.K) — 재는 것도 그 크기로
        int timeW = Math.Max((Gdi.Width(dc, Stack.FSmall, Time) + Gdi.K - 1) / Gdi.K, P(24));
        lines = Body.Length > 0 ? Gdi.Lines(dc, Stack.FBody, Body, tw * Gdi.K, 2) : new string[0];
        int titleH = P(22), lineH = P(20);
        int textH = titleH + (lines.Length > 0 ? P(1) + lineH * lines.Length : 0);
        int H = Math.Max(pad + av + pad, pad + textH + pad);
        Box = new Rectangle(M, M, W, H);
        rAv = new Rectangle(M + pad, M + pad, av, av);
        int ty0 = lines.Length > 0 ? M + pad : M + (H - titleH) / 2;
        rText = new Rectangle(rAv.Right + gap, ty0, tw, textH);
        rTitle = new Rectangle(0, 0, tw - timeW - P(8), titleH); // rText 안
        rTime = new Rectangle(tw - timeW, 0, timeW, titleH);
        rLines = new Rectangle[lines.Length];
        for (int i = 0; i < lines.Length; i++) rLines[i] = new Rectangle(0, titleH + P(1) + lineH * i, tw, lineH);
        int xs = P(24);
        rX = new Rectangle(rText.Right - xs + P(4), rText.Top + (titleH - xs) / 2, xs, xs);
      } finally { Gdi.DeleteDC(dc); }
    }
    protected override CreateParams CreateParams {
      get {
        CreateParams cp = base.CreateParams;
        cp.ExStyle |= 0x80000 | 0x08000000 | 0x80 | 0x8; // LAYERED · NOACTIVATE · TOOLWINDOW(작업 표시줄 · Alt+Tab 에 없음) · TOPMOST (TopMost 속성은 창을 활성화해서 안 씀)
        return cp;
      }
    }
    protected override bool ShowWithoutActivation { get { return true; } }
    protected override void WndProc(ref Message m) {
      if (m.Msg == 0x21) { m.Result = new IntPtr(3); return; } // WM_MOUSEACTIVATE → MA_NOACTIVATE: 눌러도 포커스를 뺏지 않는다
      base.WndProc(ref m);
    }
    protected override void OnPaintBackground(PaintEventArgs e) { }
    protected override void OnPaint(PaintEventArgs e) { }

    // ── 그리기 (창 전체 = 그림자 + 카드 · 픽셀마다 투명도) ──
    static float[] BoxSizes(float sigma) {
      // 가우스 ≈ 상자 흐림 세 번
      double wIdeal = Math.Sqrt(12 * sigma * sigma / 3 + 1);
      int wl = (int)Math.Floor(wIdeal); if (wl % 2 == 0) wl--;
      int wu = wl + 2;
      double mIdeal = (12 * sigma * sigma - 3 * wl * wl - 12 * wl - 9) / (-4.0 * wl - 4);
      int m = (int)Math.Round(mIdeal);
      float[] r = new float[3];
      for (int i = 0; i < 3; i++) r[i] = ((i < m ? wl : wu) - 1) / 2f;
      return r;
    }
    static void BlurH(float[] src, float[] dst, int w, int h, int r) {
      float k = 1f / (2 * r + 1);
      for (int y = 0; y < h; y++) {
        int row = y * w; float acc = 0;
        for (int x = -r; x <= r; x++) if (x >= 0 && x < w) acc += src[row + x];
        for (int x = 0; x < w; x++) {
          dst[row + x] = acc * k;
          int a = x + r + 1, b = x - r;
          if (a < w) acc += src[row + a];
          if (b >= 0) acc -= src[row + b];
        }
      }
    }
    static void BlurV(float[] src, float[] dst, int w, int h, int r) {
      float k = 1f / (2 * r + 1);
      for (int x = 0; x < w; x++) {
        float acc = 0;
        for (int y = -r; y <= r; y++) if (y >= 0 && y < h) acc += src[y * w + x];
        for (int y = 0; y < h; y++) {
          dst[y * w + x] = acc * k;
          int a = y + r + 1, b = y - r;
          if (a < h) acc += src[a * w + x];
          if (b >= 0) acc -= src[b * w + x];
        }
      }
    }
    static float[] Gauss(float[] mask, int w, int h, float sigma) {
      float[] a = (float[])mask.Clone(), b = new float[mask.Length];
      foreach (float r in BoxSizes(sigma)) {
        int ri = Math.Max(0, (int)Math.Round(r));
        if (ri == 0) continue;
        BlurH(a, b, w, h, ri);
        BlurV(b, a, w, h, ri);
      }
      return a;
    }
    // 둥근 네모의 덮임 (0 ~ 1 · 가장자리 부드럽게)
    static float[] RoundMask(int w, int h, Rectangle r, float rad) {
      float[] m = new float[w * h];
      float cx = r.Left + r.Width / 2f, cy = r.Top + r.Height / 2f, hx = r.Width / 2f - rad, hy = r.Height / 2f - rad;
      for (int y = 0; y < h; y++) for (int x = 0; x < w; x++) {
        float qx = Math.Abs(x + 0.5f - cx) - hx, qy = Math.Abs(y + 0.5f - cy) - hy;
        float ox = Math.Max(qx, 0), oy = Math.Max(qy, 0);
        float d = (float)Math.Sqrt(ox * ox + oy * oy) + Math.Min(Math.Max(qx, qy), 0) - rad;
        m[y * w + x] = Math.Min(1f, Math.Max(0f, 0.5f - d));
      }
      return m;
    }
    static GraphicsPath RoundPath(RectangleF r, float rad) {
      GraphicsPath p = new GraphicsPath();
      float d = rad * 2;
      p.AddArc(r.Left, r.Top, d, d, 180, 90);
      p.AddArc(r.Right - d, r.Top, d, d, 270, 90);
      p.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90);
      p.AddArc(r.Left, r.Bottom - d, d, d, 90, 90);
      p.CloseFigure();
      return p;
    }
    public Bitmap Compose() {
      int W = Box.Width + 2 * M, H = Box.Height + 2 * M;
      float rad = P(12);
      // 그림자 --sh-pop: 0 12px 32px · 0 2px 6px (CSS 흐림 = 시그마 × 2)
      float[] mask = RoundMask(W, H, Box, rad);
      float[] g1 = Gauss(mask, W, H, 16 * s), g2 = Gauss(mask, W, H, 3 * s);
      int o1 = P(12), o2 = P(2);
      int[] px = new int[W * H];
      Color sc = pal.Shadow;
      for (int y = 0; y < H; y++) for (int x = 0; x < W; x++) {
        int y1 = y - o1, y2 = y - o2;
        float a1 = y1 >= 0 ? g1[y1 * W + x] * pal.Sh1 : 0, a2 = y2 >= 0 ? g2[y2 * W + x] * pal.Sh2 : 0;
        float a = a1 + a2 * (1 - a1);
        int ai = (int)Math.Round(a * 255);
        if (ai < 4) ai = 0; // 아주 옅은 끝은 버린다 — 투명한 곳은 눌림이 뒤 창으로 간다
        px[y * W + x] = (ai << 24) | (sc.R << 16) | (sc.G << 8) | sc.B;
      }
      Bitmap b = new Bitmap(W, H, System.Drawing.Imaging.PixelFormat.Format32bppArgb);
      System.Drawing.Imaging.BitmapData bd = b.LockBits(new Rectangle(0, 0, W, H), System.Drawing.Imaging.ImageLockMode.WriteOnly, b.PixelFormat);
      for (int y = 0; y < H; y++) Marshal.Copy(px, y * W, new IntPtr(bd.Scan0.ToInt64() + (long)y * bd.Stride), W);
      b.UnlockBits(bd);
      using (Graphics g = Graphics.FromImage(b)) {
        g.SmoothingMode = SmoothingMode.AntiAlias;
        g.PixelOffsetMode = PixelOffsetMode.HighQuality;
        g.InterpolationMode = InterpolationMode.HighQualityBicubic;
        using (GraphicsPath cp = RoundPath(new RectangleF(Box.X, Box.Y, Box.Width, Box.Height), rad))
        using (SolidBrush fb = new SolidBrush(pal.Float)) g.FillPath(fb, cp);
        using (GraphicsPath bp = RoundPath(new RectangleF(Box.X + 0.5f, Box.Y + 0.5f, Box.Width - 1, Box.Height - 1), rad - 0.5f))
        using (Pen rp = new Pen(pal.Rule, 1f)) g.DrawPath(rp, bp);
        // 아이콘 칸
        Color avBg = Kind == 1 ? pal.PenSoft : Kind == 2 ? pal.RedSoft : pal.Neutral;
        Color avInk = Kind == 1 ? pal.Pen : Kind == 2 ? pal.Red : pal.Ink2;
        using (GraphicsPath ap = RoundPath(new RectangleF(rAv.X, rAv.Y, rAv.Width, rAv.Height), P(10)))
        using (SolidBrush ab = new SolidBrush(avBg)) g.FillPath(ab, ap);
        Bitmap ic = Stack.IconFor(IconName, P(20));
        if (ic != null) {
          int isz = P(20);
          Rectangle ir = new Rectangle(rAv.X + (rAv.Width - isz) / 2, rAv.Y + (rAv.Height - isz) / 2, isz, isz);
          using (System.Drawing.Imaging.ImageAttributes ia = new System.Drawing.Imaging.ImageAttributes()) {
            System.Drawing.Imaging.ColorMatrix cm = new System.Drawing.Imaging.ColorMatrix(new float[][] {
              new float[] { 0, 0, 0, 0, 0 }, new float[] { 0, 0, 0, 0, 0 }, new float[] { 0, 0, 0, 0, 0 }, new float[] { 0, 0, 0, 1, 0 },
              new float[] { avInk.R / 255f, avInk.G / 255f, avInk.B / 255f, 0, 1 } });
            ia.SetColorMatrix(cm);
            g.DrawImage(ic, ir, 0, 0, ic.Width, ic.Height, GraphicsUnit.Pixel, ia);
          }
        }
        // 글자 칸: 카드 바탕 위라 불투명 → GDI 로 K배 크게 그려서 줄여 붙인다 (Gdi.Shrink · 붙일 때는 픽셀 그대로)
        using (Bitmap big = new Bitmap(rText.Width * Gdi.K, rText.Height * Gdi.K, System.Drawing.Imaging.PixelFormat.Format24bppRgb)) {
          using (Graphics tg = Graphics.FromImage(big)) {
            tg.Clear(pal.Float);
            IntPtr dc = tg.GetHdc();
            try {
              Gdi.Draw(dc, Stack.FTitle, Title, Big(rTitle), pal.Ink, false);
              if (!Hover) Gdi.Draw(dc, Stack.FSmall, Time, Big(rTime), pal.Ink4, true);
              for (int i = 0; i < lines.Length; i++) Gdi.Draw(dc, Stack.FBody, lines[i], Big(rLines[i]), pal.Ink2, false);
            } finally { tg.ReleaseHdc(dc); }
          }
          using (Bitmap tb = Gdi.Shrink(big, rText.Width, rText.Height, Gdi.Lcd())) {
            InterpolationMode im = g.InterpolationMode;
            g.InterpolationMode = InterpolationMode.NearestNeighbor;
            g.DrawImage(tb, new Rectangle(rText.X, rText.Y, rText.Width, rText.Height), 0, 0, rText.Width, rText.Height, GraphicsUnit.Pixel);
            g.InterpolationMode = im;
          }
        }
        // ✕ (올렸을 때 · 시각 자리)
        if (Hover) {
          if (OverX) using (SolidBrush hb = new SolidBrush(pal.Hover)) g.FillEllipse(hb, rX);
          using (Pen pn = new Pen(OverX ? pal.Ink : pal.Ink4, Math.Max(1f, 1.4f * s))) {
            pn.StartCap = LineCap.Round; pn.EndCap = LineCap.Round;
            float c = rX.X + rX.Width / 2f, m = rX.Y + rX.Height / 2f, r = 4.5f * s;
            g.DrawLine(pn, c - r, m - r, c + r, m + r);
            g.DrawLine(pn, c - r, m + r, c + r, m - r);
          }
        }
      }
      return b;
    }
    // 그린 것을 창에 (투명도 · 자리) — 다시 그리지 않고 자리 · 투명도만 바꿀 때도
    void Render() {
      if (bmp != null) bmp.Dispose();
      if (hbmp != IntPtr.Zero) Gdi.DeleteObject(hbmp);
      bmp = Compose();
      hbmp = bmp.GetHbitmap(Color.FromArgb(0));
    }
    public void Push() {
      if (hbmp == IntPtr.Zero || !IsHandleCreated) return;
      IntPtr screen = Gdi.GetDC(IntPtr.Zero), mem = Gdi.CreateCompatibleDC(screen);
      IntPtr old = Gdi.SelectObject(mem, hbmp);
      Gdi.POINT at = new Gdi.POINT((int)Math.Round(X), (int)Math.Round(Y)), from = new Gdi.POINT(0, 0);
      Gdi.SIZE size = new Gdi.SIZE(bmp.Width, bmp.Height);
      Gdi.BLEND bl; bl.Op = 0; bl.Flags = 0; bl.Alpha = (byte)Math.Max(0, Math.Min(255, Math.Round(A))); bl.Format = 1;
      Gdi.UpdateLayeredWindow(Handle, screen, ref at, ref size, mem, ref from, 0, ref bl, 2);
      Gdi.SelectObject(mem, old);
      Gdi.DeleteDC(mem);
      Gdi.ReleaseDC(IntPtr.Zero, screen);
    }
    public void Redraw() { Render(); Push(); }
    public void Open(int x, int y) {
      X = x + P(28); Y = y; A = 0;
      Render();
      Bounds = new Rectangle((int)X, (int)Y, bmp.Width, bmp.Height);
      IntPtr made = Handle; // 창을 만든다 (아직 안 보임)
      Push();
      Show();
      Out = true;
      MoveTo(x, y, 255, 260);
    }
    public void MoveTo(double x, double y, double a, int ms) {
      fx = X; fy = Y; fa = A; tx = x; ty = y; ta = a;
      t0 = Stack.Now(); dur = Math.Max(1, ms); Moving = true;
      Stack.Animate();
    }
    // 한 번 움직임 → 끝났나
    public bool Step(long now) {
      double p = Math.Min(1.0, (now - t0) / (double)dur), e = 1 - Math.Pow(1 - p, 3); // ease-out
      X = fx + (tx - fx) * e; Y = fy + (ty - fy) * e; A = fa + (ta - fa) * e;
      Push();
      if (p >= 1) Moving = false;
      return !Moving;
    }
    public bool Over() { return Out && new Rectangle((int)X + Box.X, (int)Y + Box.Y, Box.Width, Box.Height).Contains(Cursor.Position); }
    protected override void OnMouseMove(MouseEventArgs e) {
      base.OnMouseMove(e);
      if (Leaving) return;
      bool h = Box.Contains(e.Location), o = h && rX.Contains(e.Location);
      if (h != Hover || o != OverX) { Hover = h; OverX = o; Redraw(); }
    }
    protected override void OnMouseLeave(EventArgs e) {
      base.OnMouseLeave(e);
      if (Hover && !Leaving) { Hover = false; OverX = false; Redraw(); }
    }
    protected override void OnMouseUp(MouseEventArgs e) {
      base.OnMouseUp(e);
      if (Leaving || !Box.Contains(e.Location)) return;
      EventHandler h = (e.Button == MouseButtons.Left && !rX.Contains(e.Location)) ? Picked : Dismissed;
      if (h != null) BeginInvoke(new MethodInvoker(delegate { h(this, EventArgs.Empty); })); // 닫기는 이 눌림을 다 처리한 뒤에
    }
    protected override void Dispose(bool disposing) {
      if (disposing && bmp != null) { bmp.Dispose(); bmp = null; }
      if (hbmp != IntPtr.Zero) { Gdi.DeleteObject(hbmp); hbmp = IntPtr.Zero; }
      base.Dispose(disposing);
    }
  }
  public static class Stack {
    static readonly List<Card> cards = new List<Card>(); // 보이는 것 · 오래된 것부터
    static readonly List<Card> held = new List<Card>(); // 전체 화면이 끝나기를 기다림
    static readonly List<Card> leaving = new List<Card>(); // 사라지는 중
    static Timer life, anim;
    static readonly System.Diagnostics.Stopwatch clock = System.Diagnostics.Stopwatch.StartNew();
    public static float Scale = 1f;
    public static string IconDir = "";
    public static int LifeSec = 20; // 남지 않는 것이 떠 있는 시간
    public static Action<string, string> Open; // 누르면 (그 화면 주소 · 슬롯 — 있으면 그 세션 탭으로)
    public const int Max = 4;
    public static IntPtr FTitle, FBody, FSmall;
    static float fontScale;
    static readonly Dictionary<string, Bitmap> icons = new Dictionary<string, Bitmap>();
    public static long Now() { return clock.ElapsedMilliseconds; }
    public static int Count { get { return cards.Count + held.Count; } }
    public static void Fonts(float s) {
      if (FTitle != IntPtr.Zero && fontScale == s) return;
      foreach (IntPtr f in new IntPtr[] { FTitle, FBody, FSmall }) if (f != IntPtr.Zero) Gdi.DeleteObject(f);
      FTitle = Gdi.Font(true, (int)Math.Round(15 * s) * Gdi.K);
      FBody = Gdi.Font(false, (int)Math.Round(14 * s) * Gdi.K);
      FSmall = Gdi.Font(false, (int)Math.Round(12 * s) * Gdi.K);
      fontScale = s;
    }
    // 아이콘 = 흰 선 PNG (tools/make-icons.js) · 그 크기 이상 중 가장 작은 것
    public static Bitmap IconFor(string name, int px) {
      int[] sizes = { 20, 25, 30, 35, 40 };
      int pick = 40;
      foreach (int n in sizes) if (n >= px) { pick = n; break; }
      string k = name + "-" + pick;
      Bitmap b;
      if (icons.TryGetValue(k, out b)) return b;
      try {
        string f = System.IO.Path.Combine(IconDir, k + ".png");
        b = System.IO.File.Exists(f) ? new Bitmap(new System.IO.MemoryStream(System.IO.File.ReadAllBytes(f))) : null;
      } catch { b = null; }
      icons[k] = b;
      return b;
    }
    static List<Card> All() { List<Card> a = new List<Card>(cards); a.AddRange(held); return a; }
    // 주 화면의 지금 배율로 — 바뀌었으면 떠 있는 카드도 그 배율로 다시 그리고 자리를 다시 잡는다 (새 카드가 올 때 · 떠 있는 동안 1초마다)
    public static bool Rescale() {
      float s = Win.Dpi() / 96f;
      if (s == Scale) return false;
      Scale = s;
      foreach (Card c in leaving.ToArray()) Dispose(c);
      foreach (Card c in All()) c.Rescale(s);
      Layout();
      return true;
    }
    public static void Add(string title, string body, string time, string url, string key, int kind, bool sticky, string icon, string slot) {
      Rescale();
      Card c = new Card(title, body, time, url, key, kind, sticky, icon, Scale, Palette.Of(Palette.DarkNow()));
      c.Slot = slot ?? "";
      c.Picked += delegate { string u = c.Url, sl = c.Slot; Close(c); if (Open != null && (u.Length > 0 || sl.Length > 0)) Open(u, sl); };
      c.Dismissed += delegate { Close(c); };
      if (c.Key.Length > 0) foreach (Card o in All()) if (o.Key == c.Key) Close(o, true);
      held.Add(c);
      if (life == null) {
        life = new Timer();
        life.Interval = 1000;
        life.Tick += delegate { Tick(); };
      }
      life.Start();
      Flush();
    }
    // 꼬리표가 prefix 로 시작하는데 live 에 없으면 닫는다 (그새 답한 답 대기)
    public static int Keep(string prefix, string[] live) {
      HashSet<string> set = new HashSet<string>(live ?? new string[0]);
      int n = 0;
      foreach (Card c in All()) if (c.Key.StartsWith(prefix, StringComparison.Ordinal) && !set.Contains(c.Key)) { Close(c); n++; }
      return n;
    }
    // 닫기: 보이던 것은 흐려지며 (now = 바로) · 남은 것은 자리를 옮긴다
    public static void Close(Card c) { Close(c, false); }
    public static void Close(Card c, bool now) {
      bool shown = cards.Remove(c);
      held.Remove(c);
      if (shown && c.Out && !now) {
        c.Leaving = true;
        leaving.Add(c);
        c.MoveTo(c.X + 16 * Scale, c.Y, 0, 180);
      } else Dispose(c);
      if (shown) Layout();
    }
    static void Dispose(Card c) {
      leaving.Remove(c);
      try { c.Close(); c.Dispose(); } catch { }
    }
    public static void Clear() { foreach (Card c in All()) Close(c, true); foreach (Card c in leaving.ToArray()) Dispose(c); }
    static void Flush() {
      if (held.Count == 0 || !Win.CanShow()) return;
      List<Card> fresh = new List<Card>(held);
      held.Clear();
      cards.AddRange(fresh);
      while (cards.Count > Max) {
        Card old = cards[0];
        fresh.Remove(old);
        Close(old);
      }
      Layout();
    }
    // 새것이 아래 · 카드 사이 8px · 작업 표시줄 위 16px
    static void Layout() {
      Rectangle wa = Screen.PrimaryScreen.WorkingArea;
      int m = (int)Math.Round(16 * Scale), gap = (int)Math.Round(8 * Scale);
      int bottom = wa.Bottom - m;
      for (int i = cards.Count - 1; i >= 0; i--) {
        Card c = cards[i];
        int x = wa.Right - m - c.Box.Width - c.Box.X, y = bottom - c.Box.Height - c.Box.Y;
        if (!c.Out) c.Open(x, y);
        else if (Math.Abs(c.Y - y) > 0.5 || Math.Abs(c.X - x) > 0.5 || c.A < 255) c.MoveTo(x, y, 255, 220);
        bottom -= c.Box.Height + gap;
      }
    }
    public static void Animate() {
      if (anim == null) {
        anim = new Timer();
        anim.Interval = 15;
        anim.Tick += delegate { Frame(); };
      }
      if (!anim.Enabled) anim.Start();
    }
    static void Frame() {
      long now = Now();
      bool any = false;
      foreach (Card c in cards.ToArray()) if (c.Moving) { c.Step(now); any |= c.Moving; }
      foreach (Card c in leaving.ToArray()) {
        if (c.Step(now)) Dispose(c);
        else any = true;
      }
      if (!any) anim.Stop();
    }
    static void Tick() {
      Rescale();
      Flush();
      foreach (Card c in cards.ToArray()) {
        if (c.Sticky) continue;
        if (c.Over()) { if (c.Remain < 5) c.Remain = 5; continue; }
        if (--c.Remain <= 0) Close(c);
      }
      if (Count == 0) life.Stop();
    }
    // -Render: 화면에 띄우지 않고 그림으로 (라이트 · 다크 나란히 · 바탕 = --bg · 첫 카드는 올린 모양)
    public static Bitmap Preview(string[] titles, string[] bodies, string[] times, int[] kinds, string[] iconNames) {
      List<Bitmap> cols = new List<Bitmap>();
      foreach (bool dark in new bool[] { false, true }) {
        Palette p = Palette.Of(dark);
        List<Bitmap> imgs = new List<Bitmap>();
        int w = 0, h = 0, gap = (int)Math.Round(8 * Scale), pad = (int)Math.Round(16 * Scale);
        for (int i = 0; i < titles.Length; i++) {
          using (Card c = new Card(titles[i], bodies[i], times[i], "", "", kinds[i], false, iconNames[i], Scale, p)) {
            if (i == 0) { c.Hover = true; c.OverX = false; }
            Bitmap b = c.Compose();
            imgs.Add(b);
            w = Math.Max(w, c.Box.Width);
            h += c.Box.Height + gap;
          }
        }
        int M = (imgs[0].Width - w) / 2;
        Bitmap col = new Bitmap(w + 2 * pad + 2 * M, h - gap + 2 * pad + 2 * M);
        using (Graphics g = Graphics.FromImage(col)) {
          g.Clear(p.Bg);
          int y = pad;
          foreach (Bitmap b in imgs) {
            g.DrawImageUnscaled(b, pad, y);
            y += b.Height - 2 * M + gap;
            b.Dispose();
          }
        }
        cols.Add(col);
      }
      Bitmap all = new Bitmap(cols[0].Width + cols[1].Width, Math.Max(cols[0].Height, cols[1].Height));
      using (Graphics g = Graphics.FromImage(all)) {
        g.DrawImageUnscaled(cols[0], 0, 0);
        g.DrawImageUnscaled(cols[1], cols[0].Width, 0);
      }
      foreach (Bitmap b in cols) b.Dispose();
      return all;
    }
  }
}
'@
[CSMTray.Win]::DpiAware()
if ($TestDpi -ge 48) { [CSMTray.Win]::DpiTest = $TestDpi }
[Windows.Forms.Application]::EnableVisualStyles()
function Read-Image($path) { [Drawing.Image]::FromStream((New-Object IO.MemoryStream(, [IO.File]::ReadAllBytes($path)))) } # 파일을 잡고 있지 않게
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
$icoOnPath = Join-Path $PSScriptRoot 'tray\csm-tray.ico'
$icoOffPath = Join-Path $PSScriptRoot 'tray\csm-tray-off.ico'
# 크기는 주 화면의 지금 배율로 (알림 영역 · 메뉴 · 알림 창이 거기 있다) — 바뀌었으면 다시 만든다 (→ $true · Sync-Dpi 가 떠 있는 메뉴에 입힌다)
#   줄 아이콘 = 16 × 배율 에 가장 가까운 것 (같으면 작은 것 · 그 크기의 PNG 를 그대로 — 늘이지 않음) · 글자 10pt 는 픽셀로 (포인트면 프로세스가 뜰 때의 배율로 굳는다)
$script:dpi = 0
function Set-Dpi {
  $now = [CSMTray.Win]::Dpi()
  if ($now -eq $script:dpi) { return $false }
  $script:dpi = $now
  $want = 16 * $now / 96
  $script:sz = 16, 20, 24, 32 | Sort-Object { [Math]::Abs($_ - $want) }, { $_ } | Select-Object -First 1
  $script:icons = @{}
  foreach ($n in 'home', 'clock', 'refresh', 'play', 'power', 'sync', 'list') { $script:icons[$n] = Read-Image (Join-Path $PSScriptRoot "tray\$n-$($script:sz).png") }
  $script:dots = @{ green = (New-Dot $GREEN); red = (New-Dot $RED); pen = (New-Dot $PEN); gray = (New-Dot $GRAY) }
  $s16 = [int][Math]::Round(16 * $now / 96)
  $script:small = New-Object Drawing.Size($s16, $s16)
  $script:icoOn = New-Object Drawing.Icon($icoOnPath, $script:small)
  $script:icoOff = New-Object Drawing.Icon($icoOffPath, $script:small)
  $script:font = New-Object Drawing.Font([Drawing.SystemFonts]::MenuFont.FontFamily, [single](10 * $now / 72), [Drawing.GraphicsUnit]::Pixel)
  $script:pad = [Math]::Round(3 * $now / 96)
  $true
}
[void](Set-Dpi)
# 알림 창 (SPEC 15.1): 배율 · 아이콘(bin/tray/toast) · 글꼴 = 화면 글꼴 Pretendard — bin/tray-font.js 가 WOFF2 를 TrueType 으로 풀어 둔다 (처음 한 번 · 이 프로세스에만 올림 · 못 하면 맑은 고딕)
[CSMTray.Stack]::Scale = $dpi / 96
[CSMTray.Stack]::IconDir = Join-Path $PSScriptRoot 'tray\toast'
$fontTtf = Join-Path $cfg.dataDir 'fonts\PretendardVariable.ttf'
try { $fontTtf = [string](& $node (Join-Path $PSScriptRoot 'tray-font.js') $fontTtf 2>$null | Select-Object -Last 1) } catch { $fontTtf = '' }
[void][CSMTray.Gdi]::LoadFont($fontTtf)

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
    if ($m.id -eq 'ses') {
      # 세션 목록 (메뉴를 열 때 데몬에서 받는다) — 비어 있어도 화살표가 보이게 자리 하나
      $it.DropDown.Renderer = New-Object CSMTray.Renderer
      $it.DropDown.ImageScalingSize = New-Object Drawing.Size($sz, $sz)
      $it.DropDown.Font = $font
      $ph = New-Object Windows.Forms.ToolStripMenuItem('…')
      $ph.Enabled = $false
      [void]$it.DropDownItems.Add($ph)
      $it.DropDown.add_Opened({ param($d) [CSMTray.Win]::Round($d.Handle) })
    }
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
if ($Render -and $State -contains 'toast') {
  $img = [CSMTray.Stack]::Preview(
    [string[]]@('답 대기 · wt2', '답 대기 · app_b', '데몬 멈춤', 'Fable 한도', '사용량 · 주간 80%'),
    [string[]]@('선택 창', '권한 확인 · Bash 명령을 실행해도 될지 묻는 중이다 — 터미널에서 답하거나 대시보드에서 열기', '12:09 · 세션은 그대로', 'Opus 로 전환 · 복귀 토 13:00', ''),
    [string[]]@('12:07', '12:08', '12:09', '12:31', '13:00'),
    [int[]]@(1, 1, 2, 0, 0),
    [string[]]@('bell', 'bell', 'power', 'sync', 'clock'))
  $img.Save($Render, [Drawing.Imaging.ImageFormat]::Png)
  Write-Output "그림: $Render · $($img.Width)×$($img.Height) · 배율 $([Math]::Round($dpi / 96 * 100))% · 글꼴 $(if ([CSMTray.Gdi]::Pretendard) { 'Pretendard' } else { '맑은 고딕 (Pretendard 못 올림)' })"
  exit 0
}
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
Write-Err "트레이 시작 ($Port · 데몬 $(if ($script:st.up) { '실행 중' } else { '멈춤' }) · 배율 $([Math]::Round($dpi / 96 * 100))%)$(if ($local -and -not [CSMTray.Gdi]::Pretendard) { ' · 알림 글꼴 Pretendard 못 올림 (맑은 고딕)' })"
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
# 배율이 바뀌었으면 (Set-Dpi) 떠 있는 메뉴에 입힌다: 글자 · 줄 아이콘 · 줄 간격 — 알림 영역 아이콘은 Update-Ui 가 · 세션 목록은 열 때마다 새로 만든다
function Sync-Dpi {
  if (-not (Set-Dpi)) { return }
  foreach ($strip in @($menu, $items['ses'].DropDown)) {
    $strip.ImageScalingSize = New-Object Drawing.Size($sz, $sz)
    $strip.Font = $font
  }
  foreach ($m in (Get-Model $script:st)) {
    if ($m.id -eq '-') { continue }
    $it = $items[$m.id]
    $it.Image = if ($m.dot) { $dots[$m.dot] } else { $icons[$m.icon] }
    $it.Padding = New-Object Windows.Forms.Padding(0, $pad, 0, $pad)
  }
  Write-Err "화면 배율 $([Math]::Round($dpi / 96 * 100))%"
}
function Open-Home { if ($script:st.up) { Start-Process $openUrl } }
# 알림 창 (로컬 모드 · SPEC 15.1 · CSMTray.Stack): 화면 오른쪽 아래 카드 · 누르면 그 화면 (이 PC 의 대시보드 · #탭만)
#   묶음: ask = 답 대기 · warn = 경고 (닫을 때까지) · 그 밖(mode · usage · test · 데몬 다시 뜸)은 20초
#   아이콘: 답 대기 bell · 경고 info · 데몬 power · 모드 sync · 사용량 clock · 시험 check
#   누르면: 슬롯이 있는 것(답 대기 · 그 세션의 경고)은 그 세션 탭으로 (못 찾으면 대시보드) · 그 밖은 대시보드
[CSMTray.Stack]::Open = [Action[string, string]] {
  param($u, $slot)
  try { if ($slot) { Start-Focus $slot $u } elseif ($u) { Start-Process $u } } catch { Write-Err "열기 실패: $_" }
}
function Show-Tip($title, $body, $hash, $tag = '', $g = '', $t = $null, $slot = '') {
  $url = if ($hash -match '^\./#[a-z]+$') { "http://127.0.0.1:$Port/$($hash.Substring(2))" } else { $openUrl }
  $at = if ($t) { [DateTimeOffset]::FromUnixTimeMilliseconds([int64]$t).LocalDateTime } else { Get-Date }
  $kind = switch ($g) { 'ask' { 1 } 'warn' { 2 } default { 0 } }
  $icon = if ($tag -eq 'daemon') { 'power' } else { switch ($g) { 'ask' { 'bell' } 'warn' { 'info' } 'mode' { 'sync' } 'usage' { 'clock' } 'test' { 'check' } default { 'bell' } } }
  $go = if ($g -eq 'ask' -or $g -eq 'warn') { [string]$slot } else { '' }
  [CSMTray.Stack]::Add([string]$title, [string]$body, $at.ToString('HH:mm'), $url, [string]$tag, $kind, ($kind -gt 0), $icon, $go)
  Write-Err "알림 표시 · $title"
}
# 데몬이 쌓아 둔 알림 가져오기 (로컬 모드 · /internal/notices · 처음은 번호만 — 트레이가 뜨기 전 것은 띄우지 않는다) · 하나씩 창으로 (4개까지)
#   asking = 지금 답 대기 — 그새 답한 세션의 답 대기 창은 닫는다
#   기다리지 않는다: 요청만 걸고 1초마다 끝났는지 본다 (전에는 화면 스레드에서 1.5초까지 기다렸다 · 리뷰 2026-12-02)
$script:noteSeq = $null
$script:noteJob = $null
function Start-Notices {
  if (-not $local -or -not $script:st.up -or $script:noteJob) { return }
  $body = if ($null -eq $script:noteSeq) { '{}' } else { "{`"since`":$($script:noteSeq)}" }
  try {
    $tok = (Get-Content -LiteralPath (Join-Path $cfg.dataDir 'internal-token') -Raw).Trim()
    $req = New-Object Net.Http.HttpRequestMessage([Net.Http.HttpMethod]::Post, $noticesUrl)
    [void]$req.Headers.TryAddWithoutValidation('x-csm-token', $tok)
    $req.Content = New-Object Net.Http.StringContent($body, [Text.Encoding]::UTF8, 'application/json')
    $script:noteJob = $http.SendAsync($req)
  } catch { Write-Err "알림 가져오기: $_" }
}
function Step-Notices {
  $j = $script:noteJob
  if (-not $j -or -not $j.IsCompleted) { return }
  $script:noteJob = $null
  $text = $null
  try { if ($j.Status -eq 'RanToCompletion' -and $j.Result.IsSuccessStatusCode) { $text = $j.Result.Content.ReadAsStringAsync().Result } } catch { }
  if (-not $text) { return }
  try { $r = $text | ConvertFrom-Json } catch { return }
  $list = @($r.notices)
  # 데몬이 다시 떠서 번호가 처음부터면 지금 번호를 받는다
  if ($null -ne $script:noteSeq -and [int]$r.seq -lt $script:noteSeq) { $script:noteSeq = [int]$r.seq; return }
  $script:noteSeq = [int]$r.seq
  if ($null -ne $r.asking) { [void][CSMTray.Stack]::Keep('ask:', [string[]]@($r.asking)) }
  foreach ($n in @($list | Select-Object -Last ([CSMTray.Stack]::Max))) { Show-Tip $n.title $n.body $n.url $n.tag $n.g $n.t $n.slot }
}
# 세션 목록 (SPEC 14.7): 메뉴를 열 때 데몬에서 이름 · 상태 · 탭만 받는다 (내부 API · 0.8초) · 누르면 그 탭으로
$slotsUrl = "http://127.0.0.1:$Port/internal/slots"
$focusUrl = "http://127.0.0.1:$Port/internal/focus"
$ST_TEXT = @{ ask = '답 대기'; busy = '작업 중'; shell = '셸'; idle = '대기'; pending = '적용 대기'; limit = '멈춤'; glimit = '멈춤'; off = '꺼짐'; check = '확인 필요' }
$ST_DOT = @{ ask = 'pen'; pending = 'pen'; busy = 'green'; shell = 'green'; limit = 'pen'; glimit = 'pen'; idle = 'gray'; check = 'gray' }
function Update-Sessions {
  $parent = $items['ses']
  if (-not $script:st.up) { return }
  $text = Invoke-Internal $slotsUrl '{}' 800
  if (-not $text) { return }
  try { $list = @(($text | ConvertFrom-Json).slots) } catch { return }
  $parent.DropDownItems.Clear()
  foreach ($x in $list) {
    $st = if ($x.stall) { '멈춘 듯' } elseif ($x.status -eq 'off' -and $x.parked) { '꺼 둠' } else { $ST_TEXT[[string]$x.status] }
    $it = New-Object Windows.Forms.ToolStripMenuItem("$($x.title) · $st")
    $d = if ($x.stall) { 'red' } else { $ST_DOT[[string]$x.status] }
    if ($d) { $it.Image = $dots[$d] }
    $it.ImageScaling = 'None'
    $it.Padding = New-Object Windows.Forms.Padding(0, $pad, 0, $pad)
    $it.Tag = [string]$x.id
    $it.Enabled = [bool]$x.tab
    $it.add_Click({ param($s) Start-Focus ([string]$s.Tag) $openUrl })
    [void]$parent.DropDownItems.Add($it)
  }
  if (-not $list.Count) { $e = New-Object Windows.Forms.ToolStripMenuItem('없음'); $e.Enabled = $false; [void]$parent.DropDownItems.Add($e) }
}
# 그 세션 탭으로: 방금 눌렸으니 앞으로 가져오기를 허락하고 데몬에게 (기다리지 않음 · 결과는 1초마다 봄 · 못 가면 대시보드)
$script:focusJob = $null
function Start-Focus($slot, $fallback) {
  if (-not ($slot -match '^[A-Za-z0-9_-]{1,40}$')) { if ($fallback) { Start-Process $fallback }; return }
  [void][CSMTray.Win]::AllowFg()
  try {
    $tok = (Get-Content -LiteralPath (Join-Path $cfg.dataDir 'internal-token') -Raw).Trim()
    $req = New-Object Net.Http.HttpRequestMessage([Net.Http.HttpMethod]::Post, $focusUrl)
    [void]$req.Headers.TryAddWithoutValidation('x-csm-token', $tok)
    $req.Content = New-Object Net.Http.StringContent("{`"slot`":`"$slot`"}", [Text.Encoding]::UTF8, 'application/json')
    $script:focusJob = @{ task = $httpFocus.SendAsync($req); slot = $slot; fallback = $fallback }
  } catch {
    Write-Err "탭으로 못 감 · $slot · $_"
    if ($fallback) { Start-Process $fallback }
  }
}
function Step-Focus {
  $j = $script:focusJob
  if (-not $j -or -not $j.task.IsCompleted) { return }
  $script:focusJob = $null
  $res = 'error'
  try { if ($j.task.Status -eq 'RanToCompletion') { $res = [string](($j.task.Result.Content.ReadAsStringAsync().Result | ConvertFrom-Json).result) } } catch { }
  if ($res -eq 'ok') { return }
  Write-Err "탭으로 못 감 · $($j.slot) · $res"
  if ($j.fallback) { Start-Process $j.fallback }
}
$script:clicked = $null
$menu.add_ItemClicked({ $script:clicked = $_.ClickedItem })
$menu.add_Closing({ if ($_.CloseReason -eq 'ItemClicked' -and $script:clicked -and $script:clicked.Tag -eq 'status') { $_.Cancel = $true } }) # 상태 줄은 눌러도 그대로
$menu.add_Opening({ try { Sync-Dpi } catch { Write-Err "배율: $_" }; Update-Task; Request-Fresh; Update-Ui; try { Update-Sessions } catch { Write-Err "세션 목록: $_" } })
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
#   Tailscale 은 30초마다 · 메뉴를 열면 다음 틱에 (tailscale.exe 를 5초마다 띄우지 않는다 · 리뷰 2026-12-02)
$TS_EVERY = 30
$handler = New-Object Net.Http.HttpClientHandler
$handler.UseProxy = $false
$http = New-Object Net.Http.HttpClient($handler)
$http.Timeout = [TimeSpan]::FromSeconds(3)
$httpFocus = New-Object Net.Http.HttpClient($handler)
$httpFocus.Timeout = [TimeSpan]::FromSeconds(12)
$script:probe = $null
$script:next = (Get-Date).AddSeconds(5)
$script:tsNext = (Get-Date).AddSeconds($TS_EVERY) # 뜰 때 한 번 쟀다 (Get-StateNow)
$script:upSeen = [bool]$script:st.up # 떠 있는 것을 본 뒤에만 「멈춤」을 알린다 (로그인 직후 데몬이 뜨기 전에 알리지 않게)
$script:fails = 0
$script:downSent = $false
$script:pushProc = $null
# 메뉴를 열 때: 다음 틱에 Tailscale 까지 잰다 (기다리지 않는다 — 다 재면 떠 있는 메뉴가 바뀐다)
function Request-Fresh {
  $script:tsNext = Get-Date
  if (-not $script:probe) { $script:next = Get-Date }
}
function Step-Probe {
  $p = $script:probe
  if (-not $p) {
    if ((Get-Date) -lt $script:next) { return }
    $withTs = (Get-Date) -ge $script:tsNext
    if ($withTs) { $script:tsNext = (Get-Date).AddSeconds($TS_EVERY) }
    $script:probe = @{ h = $http.GetStringAsync($healthUrl); withTs = $withTs; ts = $(if ($withTs) { Start-TsProbe } else { $null }); t0 = Get-Date }
    return
  }
  $done = $p.h.IsCompleted -and ((-not $p.ts) -or $p.ts.out.IsCompleted)
  if (-not $done -and ((Get-Date) - $p.t0).TotalSeconds -lt 6) { return }
  $text = if ($p.h.IsCompleted -and $p.h.Status -eq 'RanToCompletion') { $p.h.Result } else { $null }
  $ts = if ($p.withTs) { Read-Ts (Stop-TsProbe $p.ts) } else { [bool]$script:st.ts } # 이번에 안 쟀으면 지난 값
  $script:st = New-State (Read-Health $text) $ts
  $script:probe = $null
  $script:next = (Get-Date).AddSeconds(5)
  Start-Notices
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
  try { Sync-Dpi } catch { Write-Err "배율: $_" }
  Update-Ui
}
$timer = New-Object Windows.Forms.Timer
$timer.Interval = 1000
$timer.add_Tick({
    try {
      if ($quitEv.WaitOne(0)) { [Windows.Forms.Application]::Exit(); return } # -Quit (새 트레이로 바꿀 때)
      if ($script:act) {
        Step-Act
        if (-not $script:act) { Update-Task; $script:next = Get-Date } # 동작이 끝나면 바로 다시 잼
        Update-Ui
      }
      Step-Probe
      try { Step-Notices } catch { Write-Err "알림 가져오기: $_" }
      Step-Focus
      $pp = $script:pushProc
      if ($pp -and $pp.p.HasExited) {
        $o = if ($pp.out.IsCompleted) { $pp.out.Result.Trim() } else { '' }
        if ($local -and $o -like 'SHOW*') {
          $f = $o -split "`t"
          Show-Tip $f[1] $f[2] './#sessions' 'daemon' $(if ($pp.event -eq 'down') { 'warn' } else { '' }) # 다시 뜸이 멈춤 창을 바꿔 낀다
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
