# Session Manager PC 트레이 (SPEC 14.7 · Phase 9 · 사용자 승인 2026-11-28) — 설치 없이 Windows PowerShell 5.1 WinForms · 창 없음 · 하나만 (뮤텍스)
#   원본: hyper_hq tools/tray.ps1 · main 5de5fcc9 (같은 방식 · 같은 디자인 규칙 — hyper_hq design-system 「PC 트레이」)
#   알림 영역 아이콘: 데몬이 떠 있으면 강조색 · 멈췄으면 회색 (bin/tray/csm-tray.ico · csm-tray-off.ico — tools/make-icons.js)
#     올리면 「Session Manager · Opus · 복귀 토 13:00」 / 「Session Manager · Fable」 / 「Session Manager · 멈춤」
#   오른쪽 클릭 메뉴: 상태(못 누름 · 실행 · 모드 · 세션 · Tailscale) · 열기 · 로그 · 데몬 재시작 · 시작 · 종료 · 아이콘 두 번 누름 = 열기
#     세션 줄에 올리면 세션 목록 (상태 점 · 이름 · 상태) — 누르면 그 세션 탭으로 (SPEC 14.7 · 데몬의 도우미가 UI Automation 으로 · bin/win-helper.js)
#   알림 창의 답 대기 · 그 세션의 경고를 누르면 그 세션 탭으로 · 못 찾으면 대시보드
#   상태: 5초마다 /healthz?tray=1 (모드 · 복귀 시각 · 세션 수만) · Tailscale = tailscale CLI 의 BackendState (못 읽으면 100.64/10 주소가 있는지 · 30초마다 · 메뉴를 열 때)
#     주기마다 도는 일은 화면 스레드를 막지 않는다 (요청 · tailscale 은 따로 돌고 1초마다 끝났는지만 · 작업 유무는 뜰 때 · 메뉴를 열 때 · 동작 뒤에만)
#   로컬 모드(설정 access: local · SPEC 15.1 · Tailscale · 폰을 쓰면 안 되는 PC): Tailscale 줄 · 확인 없음 · 열기 = 127.0.0.1 ·
#     알림(답 대기 · 모드 · 사용량 · 경고 · 데몬 멈춤)을 폰 대신 알림 창으로 (데몬에서 /internal/notices 로 가져온다)
#     알림 창 = 화면과 같은 디자인의 카드가 슬랙처럼 오른쪽 아래에 미끄러져 들어온다 (Windows 알림은 잘 안 보여서 · 사용자 요청 2026-11-28) — bin/tray/Stack.cs · Card.cs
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
#   … -Quit                              떠 있는 트레이를 끔 (이름 붙은 신호 · 1초 안 · 데몬은 그대로) — tray.ps1 · bin/tray/ 를 고친 뒤 다시 띄울 때
#
#   나눠 둔 파일 (bin/tray): state.ps1 메뉴 모양 · 상태 재기 · act.ps1 동작 · draw.ps1 아이콘 · 메뉴 만들기 (점 소싱) · *.cs C# (뜰 때 한 번 컴파일)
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
Remove-Item Env:COMPlus_GCgen0size, Env:COMPlus_GCgen0MaxBudget -ErrorAction SilentlyContinue # tray.wsf 가 이 프로세스에만 준 것 (메모리 · FINDINGS 10.84) — 트레이가 띄우는 것에 물려주지 않는다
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
$GREEN = '#2b7349' # 화면 토큰 --green (라이트)
$RED = '#a01c36' # --red
$PEN = '#a9532e' # --pen (세션 목록: 답 대기 · 적용 대기)
$GRAY = '#85858e' # --ink4 (세션 목록: 대기)
$KO = [Globalization.CultureInfo]::GetCultureInfo('ko-KR')

function Write-Err($msg) {
  try { Add-Content -LiteralPath $errLog -Value ('[{0}] {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $msg) -Encoding UTF8 } catch { }
}

# 나눠 둔 것 (점 소싱 = 이 스코프에서 읽는다 · 함수 · 변수만)
$trayDir = Join-Path $PSScriptRoot 'tray'
. (Join-Path $trayDir 'state.ps1')
. (Join-Path $trayDir 'act.ps1')
. (Join-Path $trayDir 'draw.ps1')

# ───── 글자로 (-Dump · 화면에 안 띄움) ─────
if ($Dump) {
  $out = if ($fake) { foreach ($n in $State) { Format-Model $n (Get-Fake $n) } } else { Format-Model "지금 · $Port" (Get-StateNow) }
  Write-Output ($out -join "`n`n")
  exit 0
}

# ───── 동작만 (-Do · 화면에 안 띄움) ─────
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

# ───── 화면 (WinForms) ─────
Add-Type -AssemblyName System.Windows.Forms, System.Drawing, System.Net.Http
# C# (bin/tray/*.cs — 메뉴 · 알림 창): 뜰 때 한 번에 컴파일 (한 어셈블리)
Add-Type -ReferencedAssemblies System.Windows.Forms, System.Drawing -LiteralPath ([IO.Directory]::GetFiles($trayDir, '*.cs'))
[CSMTray.Win]::DpiAware()
if ($TestDpi -ge 48) { [CSMTray.Win]::DpiTest = $TestDpi }
[Windows.Forms.Application]::EnableVisualStyles()
[void](Set-Dpi)
# 알림 창 (SPEC 15.1): 배율 · 아이콘(bin/tray/toast) · 글꼴 = 화면 글꼴 Pretendard — bin/tray-font.js 가 WOFF2 를 TrueType 으로 풀어 둔다 (처음 한 번 · 이 프로세스에만 올림 · 못 하면 맑은 고딕)
[CSMTray.Stack]::Scale = $dpi / 96
[CSMTray.Stack]::IconDir = Join-Path $PSScriptRoot 'tray\toast'
$fontTtf = Join-Path $cfg.dataDir 'fonts\PretendardVariable.ttf'
try { $fontTtf = [string](& $node (Join-Path $PSScriptRoot 'tray-font.js') $fontTtf 2>$null | Select-Object -Last 1) } catch { $fontTtf = '' }
[void][CSMTray.Gdi]::LoadFont($fontTtf)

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
  $g.Clear([Drawing.ColorTranslator]::FromHtml('#f2f2f4'))
  $g.TextRenderingHint = 'ClearTypeGridFit'
  $ink = New-Object Drawing.SolidBrush([Drawing.ColorTranslator]::FromHtml('#19191c'))
  $ink3 = New-Object Drawing.SolidBrush([Drawing.ColorTranslator]::FromHtml('#606068'))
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
  if ($null -ne $script:noteSeq -and [int]$r.seq -lt $script:noteSeq) { $script:noteSeq = 0; return } # 데몬이 다시 떴다 (번호가 처음부터) → 그 데몬이 뜬 뒤의 것은 다음에 모두 받는다 (2026-12-22 리뷰 — 지금 번호로 맞추면 그사이 것을 놓친다)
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
