# PC 트레이: 메뉴 모양 · 상태 재기 · 글자로 (실제 트레이 · -Dump · -Render 가 같이 씀)
#   bin/tray.ps1 이 점 소싱한다 (같은 스코프 — 변수 · 함수가 tray.ps1 의 것과 같다 · $PSScriptRoot 대신 $trayDir) · 함수 · 변수만 (exit 없음)
# (UTF-8 BOM: Windows PowerShell 5.1 이 한글을 바르게 읽게)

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
  if (-not $st.up) { return 'Session Manager · 멈춤' }
  $other = Get-ModeName $st
  if ($other) { return $(if ($st.backShort) { "Session Manager · $other · 복귀 $($st.backShort)" } else { "Session Manager · $other" }) }
  "Session Manager · $(Get-FableName $st)"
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
