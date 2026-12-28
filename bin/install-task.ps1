# 작업 스케줄러 「claude-session-manager」 등록 · 해제 (SPEC 17 · WORKPLAN Phase 6)
#   관리자 PowerShell 에서:
#     powershell -ExecutionPolicy Bypass -File bin\install-task.ps1 -DryRun       무엇을 할지만 보여 준다 (바꾸지 않음)
#     powershell -ExecutionPolicy Bypass -File bin\install-task.ps1               등록 (있으면 갱신)
#     powershell -ExecutionPolicy Bypass -File bin\install-task.ps1 -Remove       해제
#     powershell -ExecutionPolicy Bypass -File bin\install-task.ps1 -DisableOld   기존 「hyper_hq-claude」를 끈다 (지우지 않음)
#     powershell -ExecutionPolicy Bypass -File bin\install-task.ps1 -EnableOld    기존 작업을 다시 켠다 (되돌리기)
#     … -DisableOld -OldName <작업 이름>                                          기존 작업의 이름이 다른 PC (-EnableOld · -DryRun 에도)
#     powershell -ExecutionPolicy Bypass -File bin\install-task.ps1 -Tray [-DryRun | -Remove]   PC 트레이 작업만 (SPEC 14.7 · 관리자 아니어도 됨)
# - 로그인 30초 뒤 · 가장 높은 권한 · 대화형 로그온 (사용자 화면에 WT 창을 띄워야 함)
# - 창 없이: conhost.exe --headless node src\daemon.js --boot --log data\daemon.log (FINDINGS 10.15)
# - 실패하면 1분 간격으로 3번까지 다시 실행
# - PC 트레이 「claude-session-manager-tray」: 로그인할 때 · 보통 권한 · 창 없이 (wscript.exe //B bin\tray.wsf) · 데몬과 따로 (데몬이 멈춰도 남는다)
#   -Tray 없이 등록 · 해제하면 데몬 작업과 같이 · 등록하면 떠 있는 트레이를 끄고 새로 띄운다 (tray.ps1 -Quit)
# - 「hyper_hq」 · 「hyper_hq-tray」(hyper_hq 실사용 서버 · 트레이) 작업은 건드리지 않는다
# (UTF-8 BOM: Windows PowerShell 5.1 이 한글을 바르게 읽게)
param([switch]$Remove, [switch]$DryRun, [switch]$DisableOld, [switch]$EnableOld, [switch]$Tray, [string]$Config, [string]$OldName = 'hyper_hq-claude')
$ErrorActionPreference = 'Stop'
$name = 'claude-session-manager'
$trayName = 'claude-session-manager-tray'
$old = $OldName.Trim()
$untouchable = @('hyper_hq', 'hyper_hq-tray')
$root = Split-Path -Parent $PSScriptRoot
$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if ($untouchable -contains $trayName) { throw '건드리면 안 되는 작업 이름' }

# PC 트레이 작업 (SPEC 14.7): 로그인할 때 · 보통 권한 · 창 없이 · 하나만 (tray.ps1 의 뮤텍스)
function Install-Tray {
  $wsf = Join-Path $root 'bin\tray.wsf'
  if (-not (Test-Path $wsf)) { Write-Host "없음: $wsf"; exit 1 }
  $a = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument "//B `"$wsf`"" -WorkingDirectory $root
  $tr = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
  $pr = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Limited
  $se = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
  if ($DryRun) {
    $cur = Get-ScheduledTask -TaskName $trayName -ErrorAction SilentlyContinue
    Write-Host "등록할 작업: $trayName · 로그인할 때 · 보통 권한 · 대화형 · 사용자 $env:USERNAME"
    Write-Host "  실행: wscript.exe //B `"$wsf`""
    Write-Host "  지금: $(if ($cur) { "있음 ($($cur.State)) → 갱신" } else { '없음 → 새로' }) · 등록하면 떠 있는 트레이를 끄고 새로 띄운다"
    return
  }
  & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $root 'bin\tray.ps1') -Quit | Out-Null
  Register-ScheduledTask -TaskName $trayName -Action $a -Trigger $tr -Principal $pr -Settings $se -Description 'Session Manager PC 트레이 (claude_session_manager · 로그인할 때 · 창 없음)' -Force | Out-Null
  Start-ScheduledTask -TaskName $trayName
  Write-Host "등록 · 시작: $trayName (로그인할 때 · 보통 권한) · 해제: -Tray -Remove"
}
function Remove-Tray {
  if ($DryRun) { Write-Host "해제할 작업: $trayName (떠 있는 트레이도 끔)"; return }
  & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $root 'bin\tray.ps1') -Quit | Out-Null
  Unregister-ScheduledTask -TaskName $trayName -Confirm:$false -ErrorAction SilentlyContinue
  Write-Host "해제: $trayName"
}
if ($Tray) {
  if ($Remove) { Remove-Tray } else { Install-Tray }
  exit 0
}

function Need-Admin {
  if (-not $admin) { Write-Host '관리자 PowerShell 에서 실행 (가장 높은 권한 작업은 관리자만 등록 · 변경)'; exit 1 }
}

if ($untouchable -contains $name -or $untouchable -contains $old) { throw '건드리면 안 되는 작업 이름' }
# -OldName: 이름 하나만 (Get-ScheduledTask 는 * ? [ ] 를 여러 작업으로 받는다) · 이 스크립트가 등록하는 작업은 기존 작업이 아니다
if (-not $old -or $old -match '[*?\[\]\\/]' -or $old -eq $name -or $old -eq $trayName) { Write-Host "기존 작업 이름이 아님: $OldName"; exit 1 }

if ($DisableOld -or $EnableOld) {
  $t = @(Get-ScheduledTask -TaskName $old -ErrorAction SilentlyContinue)
  if (-not $t.Count) { Write-Host "없음: $old"; exit 0 }
  if ($t.Count -gt 1) { Write-Host "같은 이름의 작업이 $($t.Count)개: $(($t | ForEach-Object { $_.TaskPath + $_.TaskName }) -join ' · ')"; exit 1 }
  $t = $t[0]
  $what = if ($DisableOld) { '끄기' } else { '켜기' }
  if ($DryRun) { Write-Host "$what 할 작업: $old (지금 $($t.State))"; exit 0 }
  Need-Admin
  if ($DisableOld) { $t | Disable-ScheduledTask | Out-Null } else { $t | Enable-ScheduledTask | Out-Null }
  Write-Host "$what`: $old"
  exit 0
}

if ($Remove) {
  if ($DryRun) { Write-Host "해제할 작업: $name"; Remove-Tray; exit 0 }
  Need-Admin
  Unregister-ScheduledTask -TaskName $name -Confirm:$false -ErrorAction SilentlyContinue
  Write-Host "해제: $name"
  Remove-Tray
  exit 0
}

$nodeCmd = Get-Command node.exe -ErrorAction SilentlyContinue
$node = if ($nodeCmd) { $nodeCmd.Source } else { 'C:\Program Files\nodejs\node.exe' }
$daemon = Join-Path $root 'src\daemon.js'
$cfg = if ($Config) { (Resolve-Path $Config).Path } else { Join-Path $root 'config.json' }
foreach ($p in @($node, $daemon, $cfg)) { if (-not (Test-Path $p)) { Write-Host "없음: $p"; exit 1 } }
# 로그는 설정의 dataDir 에 — 데몬과 같은 코드로 읽는다 (트레이 「로그」 · restart-daemon.ps1 이 보는 곳 · 전에는 늘 data\ 였다 · 리뷰 2026-12-02)
#   경로는 ASCII 로 받는다 (관리자 콘솔의 코드 페이지와 상관없이)
$js = "const c = require(process.argv[1]).loadConfig(process.argv[2]); console.log(JSON.stringify(c.dataDir).replace(/[^\x20-\x7e]/g, (ch) => '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0')))"
$dataDir = $null
try { $dataDir = (& $node -e $js (Join-Path $root 'src\config.js') $cfg) | ConvertFrom-Json } catch {}
if ($LASTEXITCODE -ne 0 -or -not $dataDir) { Write-Host "설정을 읽지 못함: $cfg"; exit 1 }
$log = Join-Path $dataDir 'daemon.log'
$arg = "--headless `"$node`" `"$daemon`" --config `"$cfg`" --boot --log `"$log`""

$action = New-ScheduledTaskAction -Execute 'conhost.exe' -Argument $arg -WorkingDirectory $root
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$trigger.Delay = 'PT30S'
$principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Highest
$settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)

if ($DryRun) {
  Write-Host "등록할 작업: $name · 로그인 30초 뒤 · 가장 높은 권한 · 대화형 · 사용자 $env:USERNAME"
  Write-Host "  실행: conhost.exe $arg"
  Write-Host "  폴더: $root"
  Write-Host "  실패하면: 1분 간격 3번 다시"
  Write-Host "  관리자 PowerShell 인가: $admin"
  $cur = Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue
  Write-Host "  지금: $(if ($cur) { "있음 ($($cur.State)) → 갱신" } else { '없음 → 새로' })"
  $o = Get-ScheduledTask -TaskName $old -ErrorAction SilentlyContinue
  Write-Host "  기존 $old`: $(if ($o) { $o.State } else { '없음' }) (이 스크립트는 -DisableOld 를 줄 때만 끈다)"
  Install-Tray
  exit 0
}
Need-Admin
Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Description 'Claude 세션 관리 데몬 (claude_session_manager · 로그인 30초 뒤 · 창 없음)' -Force | Out-Null
Write-Host "등록: $name (로그인 30초 뒤 · 가장 높은 권한) · 해제: -Remove"
Install-Tray
