# 세션 탭으로 가기 (SPEC 14.7 · 사용자 승인 2026-11-28) — 데몬이 부른다 (win/focus.js · 트레이가 알림 · 메뉴를 눌렀을 때)
#   powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File bin\focus-tab.ps1 -Title <슬롯 이름> [-NameB64 <세션 이름 base64>] [-WtPid <WindowsTerminal pid>]
#   … -File bin\focus-tab.ps1 -Serve      띄워 두기 (2026-12-01 · FINDINGS 10.64 — 누를 때마다 새로 띄우면 PowerShell 이 뜨고 C# 을 컴파일하는 데만 0.3초 넘게 든다)
#       표준 입력의 한 줄 = 요청 하나 「번호 <탭> 슬롯 이름 <탭> 세션 이름 base64 <탭> WT pid(없으면 0)」 → 답 「번호 <탭> ok | notfound | error 이유」
#       준비되면 「ready」 한 줄 · 입력이 닫히면(데몬이 끝나거나 그만 쓰면) 같이 끝난다 · 요청마다 창 · 탭을 새로 찾는다 (붙잡아 두는 것 없음)
#       탭 옮기기 (2026-12-30 · SPEC 14.16): 「번호 <탭> @arrange <탭> 슬롯 이름:세션 이름 base64,… (슬롯 순서대로) <탭> 입력이 멎은 지(ms)」 → 「번호 <탭> ok 칸 못 찾음 | more 칸 못 찾음 | busy | nomenu | error 이유」 (tab-order.cs · 처음 부를 때 컴파일)
# Windows Terminal 창(CASCADIA_HOSTING_WINDOW_CLASS)들에서 그 슬롯의 탭을 UI Automation 으로 찾아 고르고 그 창을 앞으로
#   - 탭 찾기 (앞의 것이 이긴다 · SPEC 14.7)
#       1. 제목이 슬롯 이름과 같거나 「상태 표시 + 빈칸 + 슬롯 이름」이다 — claude 가 꺼져 있는 탭 · 설정 tabTitle: slot 으로 띄운 탭 · 데몬이 새 대화로 띄운 세션 (이름 = 슬롯 이름)
#       2. 제목이 세션 이름과 같거나 「상태 표시 + 빈칸 + 세션 이름」이다 — Claude Code 가 쓴 제목 (쉼 ✳ · 작업 중 ◐ ◑ · 표시는 빈칸 없는 글자 셋까지)
#   - 세션 이름은 base64(UTF-8)로 받는다 (- 로 시작해도 옵션으로 읽히지 않게) · 견주기만 한다
#   - 앞으로 가져오기는 트레이가 허락해 둔다 (방금 눌린 트레이가 AllowSetForegroundWindow)
#   - 입력은 보내지 않는다: 탭 고르기(SelectionItem) · 창 되살리기 · 앞으로만
# 찍는 것: ok · notfound · error <이유> (끝 코드 0 · 3 · 1)
# (UTF-8 BOM: Windows PowerShell 5.1 이 한글을 바르게 읽게)
param(
  [Parameter(Mandatory = $true, ParameterSetName = 'once')][ValidatePattern('^[A-Za-z0-9_-]{1,40}$')][string]$Title,
  [Parameter(ParameterSetName = 'once')][ValidatePattern('^[A-Za-z0-9+/=]{0,700}$')][string]$NameB64 = '',
  [Parameter(ParameterSetName = 'once')][int]$WtPid = 0,
  [Parameter(Mandatory = $true, ParameterSetName = 'serve')][switch]$Serve
)
$ErrorActionPreference = 'Stop'
function Get-Short($e) {
  $m = [string]$e.Exception.Message -replace '\s+', ' '
  $m.Substring(0, [Math]::Min(80, $m.Length))
}
try {
  Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class CsmFocus {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
}
'@
  $A = [Windows.Automation.AutomationElement]
  $byClass = New-Object Windows.Automation.PropertyCondition($A::ClassNameProperty, 'CASCADIA_HOSTING_WINDOW_CLASS')
  $isTab = New-Object Windows.Automation.PropertyCondition($A::ControlTypeProperty, [Windows.Automation.ControlType]::TabItem)
} catch {
  Write-Output ("error {0}" -f (Get-Short $_))
  exit 1
}

# 그 탭을 찾아 고르고 창을 앞으로 → ok · notfound (못 하면 던진다)
function Invoke-Focus([string]$Title, [string]$NameB64, [int]$WtPid) {
  $cond = if ($WtPid -gt 0) {
    New-Object Windows.Automation.AndCondition($byClass, (New-Object Windows.Automation.PropertyCondition($A::ProcessIdProperty, $WtPid)))
  } else { $byClass }
  $Name = ''
  if ($NameB64) { $Name = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($NameB64)) }
  $hit = $null      # 제목 = 슬롯 이름
  $hitName = $null  # 제목 = (상태 표시 +) 세션 이름
  foreach ($win in $A::RootElement.FindAll([Windows.Automation.TreeScope]::Children, $cond)) {
    foreach ($tab in $win.FindAll([Windows.Automation.TreeScope]::Descendants, $isTab)) {
      $n = [string]$tab.Current.Name
      $bare = $n -replace '^\S{1,3}\s+', '' # 상태 표시를 뗀 제목
      if (($n -ceq $Title) -or ($bare -ceq $Title)) { $hit = @($win, $tab); break }
      if (-not $hitName -and $Name -and (($n -ceq $Name) -or ($bare -ceq $Name))) { $hitName = @($win, $tab) }
    }
    if ($hit) { break }
  }
  if (-not $hit) { $hit = $hitName }
  if (-not $hit) { return 'notfound' }
  $win = $hit[0]
  $tab = $hit[1]
  $sel = $null
  if ($tab.TryGetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern, [ref]$sel)) { $sel.Select() }
  $h = [IntPtr]$win.Current.NativeWindowHandle
  if ([CsmFocus]::IsIconic($h)) { [void][CsmFocus]::ShowWindow($h, 9) } # SW_RESTORE
  [void][CsmFocus]::SetForegroundWindow($h)
  'ok'
}

# 탭을 슬롯 순서대로 (tab-order.cs) — 받은 글자는 여기서 다시 검사한다
function Invoke-Arrange([string]$Spec, [string]$IdleMs) {
  if ($Spec.Length -gt 40000 -or $Spec -cnotmatch '^[A-Za-z0-9_-]{1,40}:[A-Za-z0-9+/=]{0,700}(,[A-Za-z0-9_-]{1,40}:[A-Za-z0-9+/=]{0,700})*$' -or $IdleMs -notmatch '^\d{1,6}$') { return 'error request' }
  if (-not ('CsmTabs' -as [type])) { Add-Type -ReferencedAssemblies UIAutomationClient, UIAutomationTypes, WindowsBase -LiteralPath (Join-Path $PSScriptRoot 'tab-order.cs') }
  [CsmTabs]::Run($Spec, [int]$IdleMs)
}

if ($Serve) {
  # 첫 요청이 느리지 않게 UI Automation 을 미리 한 번 깨운다 (창 목록만 읽는다)
  try { [void]$A::RootElement.FindAll([Windows.Automation.TreeScope]::Children, $byClass) } catch { }
  try { [Console]::OutputEncoding = New-Object Text.UTF8Encoding $false } catch { }
  [Console]::Out.WriteLine('ready')
  [Console]::Out.Flush()
  while ($true) {
    $line = [Console]::In.ReadLine()
    if ($null -eq $line) { break }
    $f = $line.Split("`t")
    if ($f.Length -ne 4 -or $f[0] -notmatch '^\d{1,9}$') { continue }
    $res = 'error request'
    if ($f[1] -ceq '@arrange') {
      try { $res = Invoke-Arrange $f[2] $f[3] } catch { $res = "error $(Get-Short $_)" }
    } elseif ($f[1] -cmatch '^[A-Za-z0-9_-]{1,40}$' -and $f[2] -cmatch '^[A-Za-z0-9+/=]{0,700}$' -and $f[3] -match '^\d{1,9}$') {
      try { $res = Invoke-Focus $f[1] $f[2] ([int]$f[3]) } catch { $res = "error $(Get-Short $_)" }
    }
    [Console]::Out.WriteLine("$($f[0])`t$res")
    [Console]::Out.Flush()
  }
  exit 0
}

try {
  $res = Invoke-Focus $Title $NameB64 $WtPid
} catch {
  Write-Output ("error {0}" -f (Get-Short $_))
  exit 1
}
Write-Output $res
exit $(if ($res -eq 'ok') { 0 } else { 3 })
