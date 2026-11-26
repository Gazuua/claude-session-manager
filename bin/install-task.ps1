# 작업 스케줄러 「claude-session-manager」 등록 · 해제 (SPEC 17 · WORKPLAN Phase 6)
#   관리자 PowerShell 에서:
#     powershell -ExecutionPolicy Bypass -File bin\install-task.ps1 -DryRun       무엇을 할지만 보여 준다 (바꾸지 않음)
#     powershell -ExecutionPolicy Bypass -File bin\install-task.ps1               등록 (있으면 갱신)
#     powershell -ExecutionPolicy Bypass -File bin\install-task.ps1 -Remove       해제
#     powershell -ExecutionPolicy Bypass -File bin\install-task.ps1 -DisableOld   기존 「hyper_hq-claude」를 끈다 (지우지 않음)
#     powershell -ExecutionPolicy Bypass -File bin\install-task.ps1 -EnableOld    기존 작업을 다시 켠다 (되돌리기)
# - 로그인 30초 뒤 · 가장 높은 권한 · 대화형 로그온 (사용자 화면에 WT 창을 띄워야 함)
# - 창 없이: conhost.exe --headless node src\daemon.js --boot --log data\daemon.log (FINDINGS 10.15)
# - 실패하면 1분 간격으로 3번까지 다시 실행
# - 「hyper_hq」 · 「hyper_hq-tray」(hyper_hq 실사용 서버 · 트레이) 작업은 건드리지 않는다
# (UTF-8 BOM: Windows PowerShell 5.1 이 한글을 바르게 읽게)
param([switch]$Remove, [switch]$DryRun, [switch]$DisableOld, [switch]$EnableOld, [string]$Config)
$ErrorActionPreference = 'Stop'
$name = 'claude-session-manager'
$old = 'hyper_hq-claude'
$untouchable = @('hyper_hq', 'hyper_hq-tray')
$root = Split-Path -Parent $PSScriptRoot
$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)

function Need-Admin {
  if (-not $admin) { Write-Host '관리자 PowerShell 에서 실행 (가장 높은 권한 작업은 관리자만 등록 · 변경)'; exit 1 }
}

if ($untouchable -contains $name -or $untouchable -contains $old) { throw '건드리면 안 되는 작업 이름' }

if ($DisableOld -or $EnableOld) {
  $t = Get-ScheduledTask -TaskName $old -ErrorAction SilentlyContinue
  if (-not $t) { Write-Host "없음: $old"; exit 0 }
  $what = if ($DisableOld) { '끄기' } else { '켜기' }
  if ($DryRun) { Write-Host "$what 할 작업: $old (지금 $($t.State))"; exit 0 }
  Need-Admin
  if ($DisableOld) { Disable-ScheduledTask -TaskName $old | Out-Null } else { Enable-ScheduledTask -TaskName $old | Out-Null }
  Write-Host "$what`: $old"
  exit 0
}

if ($Remove) {
  if ($DryRun) { Write-Host "해제할 작업: $name"; exit 0 }
  Need-Admin
  Unregister-ScheduledTask -TaskName $name -Confirm:$false -ErrorAction SilentlyContinue
  Write-Host "해제: $name"
  exit 0
}

$nodeCmd = Get-Command node.exe -ErrorAction SilentlyContinue
$node = if ($nodeCmd) { $nodeCmd.Source } else { 'C:\Program Files\nodejs\node.exe' }
$daemon = Join-Path $root 'src\daemon.js'
$cfg = if ($Config) { (Resolve-Path $Config).Path } else { Join-Path $root 'config.json' }
$log = Join-Path $root 'data\daemon.log'
foreach ($p in @($node, $daemon, $cfg)) { if (-not (Test-Path $p)) { Write-Host "없음: $p"; exit 1 } }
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
  exit 0
}
Need-Admin
Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Description 'Claude 세션 관리 데몬 (claude_session_manager · 로그인 30초 뒤 · 창 없음)' -Force | Out-Null
Write-Host "등록: $name (로그인 30초 뒤 · 가장 높은 권한) · 해제: -Remove"
