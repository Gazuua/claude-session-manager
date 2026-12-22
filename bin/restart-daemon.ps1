# 데몬 다시 띄우기 — 코드를 바꾼 뒤 운영에 반영할 때 (README 운영 · FINDINGS 10.30)
#   관리자 PowerShell 에서:
#     powershell -ExecutionPolicy Bypass -File bin\restart-daemon.ps1 -CheckOnly   지금 반영해도 되는지만 본다 (바꾸지 않음)
#     powershell -ExecutionPolicy Bypass -File bin\restart-daemon.ps1              반영
# - 순서: 상태 확인 → 작업 멈춤 → 옛 데몬이 끝난 것을 확인 → 작업 시작 → 새 데몬 · 세션 확인
# - 하나라도 확인이 안 되면 그 자리에서 멈춘다 (아무것도 추측해서 넘어가지 않는다)
#   · 옛 데몬이 살아 있는데 시작하면 새 데몬이 잠금에 막혀 끝나고, 아무도 다시 띄워 주지 않는다 (2026-11-14 에 20초 빈 적이 있다)
#   · 상태는 tailnet 주소로만 읽힌다 (127.0.0.1 의 /api 는 신원 헤더가 없어 거부 · SPEC 15)
# - 데몬만 다시 뜬다. 세션 탭 · 래퍼 · claude 는 건드리지 않는다 (같은 로그인에서는 탭을 다시 띄우지 않는다)
# - 작업 스케줄러 등록 내용은 바꾸지 않는다 (있는 작업을 멈추고 시작할 뿐 · 등록 · 변경은 bin\install-task.ps1)
# (UTF-8 BOM: Windows PowerShell 5.1 이 한글을 바르게 읽게)
# - -BeforeStart <node 스크립트>: 옛 데몬이 끝난 뒤 · 새 데몬을 켜기 전에 한 번 돌린다 (상태 파일을 고칠 때 — 데몬이 떠 있으면 제 것으로 덮어쓴다)
#   실패해도 새 데몬은 켠다 (데몬이 없는 쪽이 더 나쁘다) · 끝에 실패를 알리고 코드 1 로 끝난다
param([switch]$CheckOnly, [string]$Config = 'config.json', [string]$TaskName = 'claude-session-manager', [string]$BeforeStart = '')
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot

function Stop-Here($why) {
  Write-Host "멈춤: $why"
  exit 1
}
# 그 pid 가 그때 그 프로세스로 살아 있는가 (pid 가 다른 프로세스에 다시 쓰였으면 아님)
function Test-Same($id, $start) {
  $p = Get-Process -Id $id -ErrorAction SilentlyContinue
  return [bool]($p -and $p.StartTime -eq $start)
}

# 1. 설정 (데몬과 같은 코드로 읽는다 — extends · 기본값 · 상대 경로)
#   글자는 ASCII 로 받는다 (콘솔 코드 페이지가 949 면 경로의 한글이 깨져 「잠금 파일의 pid 가 다름」으로 멈췄다 · install-task.ps1 과 같다 · 2026-12-22 리뷰)
$js = "const c = require(process.argv[1]).loadConfig(process.argv[2]); console.log(JSON.stringify({ port: c.port, dataDir: c.dataDir, hosts: c.allowedHosts, access: c.access }).replace(/[^\x20-\x7e]/g, (ch) => '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0')))"
$raw = & node -e $js (Join-Path $root 'src\config.js') (Join-Path $root $Config)
if ($LASTEXITCODE -ne 0 -or -not $raw) { Stop-Here "설정을 읽지 못함: $Config" }
$cfg = $raw | ConvertFrom-Json
# 새 코드로 뜰 수 있는가 (설정 · 관리 목록 검사) — 옛 데몬을 끈 뒤에 알면 늦다 (2026-12-22 리뷰)
& node (Join-Path $root 'src\daemon.js') --config (Join-Path $root $Config) --check | Out-Null
if ($LASTEXITCODE -ne 0) { Stop-Here '설정 · 관리 목록 검사 실패 — npm run check 로 까닭을 본다' }
# 상태는 운영에서는 tailnet 주소로만 읽힌다 (127.0.0.1 의 /api 는 신원 헤더가 없어 거부) · 로컬 모드(access: local · SPEC 15.1)는 127.0.0.1 로
if ($cfg.access -eq 'local') {
  $statusUrl = "http://127.0.0.1:$($cfg.port)/api/status"
} else {
  $tailnet = @($cfg.hosts | Where-Object { $_ -notmatch '^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$' })[0]
  if (-not $tailnet) { Stop-Here 'allowedHosts 에 tailnet 주소가 없음 (상태를 읽을 수 없다)' }
  $statusUrl = "https://$tailnet/api/status"
}
$healthUrl = "http://127.0.0.1:$($cfg.port)/healthz"
$lockFile = Join-Path $cfg.dataDir 'daemon.lock'

function Get-Status {
  try { return Invoke-RestMethod -Uri $statusUrl -TimeoutSec 15 } catch { return $null }
}

# 2. 지금 상태: 읽히는가 · 이 설정의 데몬인가 · 진행 중인 일이 없는가
$s = Get-Status
if (-not $s -or -not $s.daemon -or -not $s.slots) { Stop-Here "상태를 읽지 못함: $statusUrl" }
$old = 0
if (-not [int]::TryParse([string]$s.daemon.pid, [ref]$old) -or $old -le 4) { Stop-Here '데몬 pid 를 알 수 없음' }
if ($s.daemon.config -ne (Split-Path -Leaf $Config)) { Stop-Here "다른 설정의 데몬: $($s.daemon.config)" }
$lock = $null
try { $lock = Get-Content -Raw -Encoding UTF8 $lockFile | ConvertFrom-Json } catch {}
if (-not $lock -or [int]$lock.pid -ne $old) { Stop-Here "잠금 파일의 pid 가 데몬과 다름: $lockFile" }
$oldProc = Get-Process -Id $old -ErrorAction SilentlyContinue
if (-not $oldProc -or $oldProc.ProcessName -ne 'node') { Stop-Here "데몬 프로세스를 찾지 못함: $old" }
$oldStart = $oldProc.StartTime

$busy = @()
if ($s.cutover -and ($s.cutover.pending -or $s.cutover.running)) { $busy += '기존 탭 교체' }
if ($s.recreate -and ($s.recreate.pending -or $s.recreate.running)) { $busy += '탭 다시 만들기' }
if ($s.updates -and $s.updates.updating) { $busy += 'Claude Code 업데이트' }
# 데몬이 끄고 다시 띄우는 중 (재시작 · 압축 · 끄기): 상태 파일의 의도로 본다 — 탭이 남을 때까지만 있고 화면 상태에는 없다
#   「탭은 있고 claude 는 꺼짐」으로 보면 꺼 둔 세션 · 프롬프트의 셸 탭 · 「세션 종료됨」의 래퍼 탭(평소 상태)도 걸려 반영을 못 했다 (리뷰 2026-12-02)
#   5분 넘은 의도는 진행 중으로 보지 않는다 (다시 뜨기를 기다리는 것은 2분 · 한 번 더 2분)
$stateFile = Join-Path $cfg.dataDir 'state.json'
$state = $null
foreach ($try in 1, 2) {
  try { $state = Get-Content -Raw -Encoding UTF8 $stateFile | ConvertFrom-Json; break } catch { Start-Sleep -Milliseconds 300 } # 데몬이 바꿔 끼우는 순간이면 한 번 더
}
if (-not $state) { Stop-Here "상태 파일을 읽지 못함: $stateFile" }
$intents = @{}
$nowMs = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
foreach ($p in @($state.slots.PSObject.Properties)) {
  foreach ($k in 'restartIntent', 'stopIntent') {
    $at = $p.Value.$k.requestedAt
    if ($at -and $nowMs - [double]$at -lt 300000) { $intents[$p.Name] = $k }
  }
}
foreach ($v in $s.slots) {
  if ($v.queued -or $v.pending -or $v.compacting) { $busy += "$($v.title) 재시작 · 압축 대기" }
  elseif ($v.starting) { $busy += "$($v.title) 켜는 중" }
  elseif ($intents[[string]$v.id]) { $busy += "$($v.title) $(if ($intents[[string]$v.id] -eq 'stopIntent') { '끄는 중' } else { '다시 뜨는 중' })" }
}
$tabs = @($s.slots | Where-Object { $_.wrapper }).Count
Write-Host "데몬 $old · 슬롯 $(@($s.slots).Count) · 래퍼 탭 $tabs · 모드 $($s.mode.mode)"
if ($busy.Count) { Stop-Here ("진행 중인 일이 있음 — " + ($busy -join ' / ')) }
if ($CheckOnly) {
  Write-Host '확인만: 지금 반영할 수 있음'
  exit 0
}

# 3. 멈춤 → 옛 데몬이 끝난 것을 확인 (끝나지 않으면 시작하지 않는다)
Stop-ScheduledTask -TaskName $TaskName
$until = (Get-Date).AddSeconds(40)
while ((Test-Same $old $oldStart) -and (Get-Date) -lt $until) { Start-Sleep -Milliseconds 500 }
if (Test-Same $old $oldStart) { Stop-Here "옛 데몬 $old 이 40초 안에 끝나지 않음 — 시작하지 않았다. 끝난 것을 보고: Start-ScheduledTask $TaskName" }
Write-Host "옛 데몬 $old 끝남"

# 3½. 켜기 전에 한 번 (-BeforeStart) — 실패해도 시작은 한다
$beforeFail = $null
if ($BeforeStart) {
  try {
    & node $BeforeStart $root
    if ($LASTEXITCODE -ne 0) { $beforeFail = "코드 $LASTEXITCODE" }
  } catch { $beforeFail = $_.Exception.Message }
  if ($beforeFail) { Write-Host "켜기 전 스크립트 실패 ($beforeFail) — 데몬은 그대로 켠다" }
}

# 4. 시작 → 새 데몬이 잠금을 잡고 응답하는지
Start-ScheduledTask -TaskName $TaskName
$new = 0
$until = (Get-Date).AddSeconds(40)
while ((Get-Date) -lt $until) {
  Start-Sleep -Milliseconds 500
  try {
    $l = Get-Content -Raw -Encoding UTF8 $lockFile | ConvertFrom-Json
    if ([int]$l.pid -ne $old -and (Get-Process -Id ([int]$l.pid) -ErrorAction SilentlyContinue)) {
      $r = Invoke-WebRequest -UseBasicParsing -Uri $healthUrl -TimeoutSec 2
      if ($r.StatusCode -eq 200) { $new = [int]$l.pid; break }
    }
  } catch {}
}
if (-not $new) { Stop-Here "새 데몬이 40초 안에 뜨지 않음 — data\daemon.log 를 본다. 다시: Start-ScheduledTask $TaskName" }

# 5. 새 데몬이 세션을 그대로 보고 있는지 (첫 점검이 끝날 때까지 잠깐 기다린다)
$after = $null
$until = (Get-Date).AddSeconds(30)
while ((Get-Date) -lt $until) {
  Start-Sleep -Seconds 2
  $after = Get-Status
  if ($after -and $after.daemon -and [int]$after.daemon.pid -eq $new -and $after.slots) { break }
  $after = $null
}
if (-not $after) { Stop-Here "새 데몬 $new 은 떴지만 상태를 읽지 못함: $statusUrl" }
$tabsAfter = @($after.slots | Where-Object { $_.wrapper }).Count
Write-Host "새 데몬 $new · 슬롯 $(@($after.slots).Count) · 래퍼 탭 $tabsAfter · 모드 $($after.mode.mode)"
if ($tabsAfter -ne $tabs -or @($after.slots).Count -ne @($s.slots).Count) { Stop-Here "세션 수가 달라짐 (전 래퍼 탭 $tabs → 지금 $tabsAfter) — 화면에서 확인" }
if ($beforeFail) { Stop-Here "데몬은 반영했지만 켜기 전 스크립트가 실패함 ($beforeFail)" }
Write-Host '반영 끝'
