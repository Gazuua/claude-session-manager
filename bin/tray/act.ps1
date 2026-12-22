# PC 트레이: 동작 (데몬 시작 · 재시작 · 종료 — 메뉴 · -Do 가 같은 길) · 데몬 멈춤 폰 알림
#   bin/tray.ps1 이 점 소싱한다 (같은 스코프 — 변수 · 함수가 tray.ps1 의 것과 같다 · $PSScriptRoot 대신 $trayDir) · 함수 · 변수만 (exit 없음)
# (UTF-8 BOM: Windows PowerShell 5.1 이 한글을 바르게 읽게)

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
  # 안 되면 오류 코드를 남기고 schtasks 로 한 번 더 — 같은 작업 스케줄러인데 길이 다르다 (Start-ScheduledTask 는 CIM · schtasks 는 COM)
  #   회사 PC 에서 Start-ScheduledTask 가 「지정된 파일을 찾을 수 없습니다」로 세 번 실패했고 작업 스케줄러 기록에는 요청조차 없었다 (FINDINGS 10.75)
  try { Start-ScheduledTask -TaskName $Task -ErrorAction Stop; return } catch {
    # 진짜 코드는 FullyQualifiedErrorId 에 있다 (「HRESULT 0x80070002,…」) — Exception.HResult 는 없는 작업에도 늘 0x80131500 이다 (2026-12-22 리뷰)
    Write-Err ("시작 실패 (Start-ScheduledTask · {0}): {1}" -f ([string]$_.FullyQualifiedErrorId -replace ',.*$', ''), $_)
  }
  $ErrorActionPreference = 'Continue' # 이 함수 안에서만: Stop 이면 5.1 은 schtasks 가 오류 글을 한 줄 내는 순간 던져 끝 코드를 못 본다
  try {
    $out = & schtasks.exe /run /tn $Task 2>&1
    if ($LASTEXITCODE -eq 0) { Write-Err "schtasks 로 시작함"; return }
    Write-Err ("시작 실패 (schtasks · 코드 {0}): {1}" -f $LASTEXITCODE, ((@($out | ForEach-Object { "$_".Trim() } | Where-Object { $_ -and $_ -notlike 'System.Management.*' }) -join ' ')))
  } catch { Write-Err "시작 실패 (schtasks): $_" }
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
