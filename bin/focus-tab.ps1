# 세션 탭으로 가기 (SPEC 14.7 · 사용자 승인 2026-11-28) — 데몬이 부른다 (win/focus.js · 트레이가 알림 · 메뉴를 눌렀을 때)
#   powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File bin\focus-tab.ps1 -Title <탭 제목> [-WtPid <WindowsTerminal pid>]
# Windows Terminal 창(CASCADIA_HOSTING_WINDOW_CLASS)들에서 이름이 꼭 같은 탭을 UI Automation 으로 찾아 고르고 그 창을 앞으로
#   - 탭 제목 = 슬롯 이름: 데몬이 띄우는 claude 는 탭 제목을 덮어쓰지 않는다 (CLAUDE_CODE_DISABLE_TERMINAL_TITLE · launchspec.js) — 그 전에 뜬 claude 의 탭은 「Claude Code」라 못 찾는다
#   - 앞으로 가져오기는 트레이가 허락해 둔다 (방금 눌린 트레이가 AllowSetForegroundWindow)
#   - 입력은 보내지 않는다: 탭 고르기(SelectionItem) · 창 되살리기 · 앞으로만
# 찍는 것: ok · notfound · error <이유> (끝 코드 0 · 3 · 1)
# (UTF-8 BOM: Windows PowerShell 5.1 이 한글을 바르게 읽게)
param(
  [Parameter(Mandatory = $true)][ValidatePattern('^[A-Za-z0-9_-]{1,40}$')][string]$Title,
  [int]$WtPid = 0
)
$ErrorActionPreference = 'Stop'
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
  $cond = if ($WtPid -gt 0) {
    New-Object Windows.Automation.AndCondition($byClass, (New-Object Windows.Automation.PropertyCondition($A::ProcessIdProperty, $WtPid)))
  } else { $byClass }
  $isTab = New-Object Windows.Automation.AndCondition(
    (New-Object Windows.Automation.PropertyCondition($A::ControlTypeProperty, [Windows.Automation.ControlType]::TabItem)),
    (New-Object Windows.Automation.PropertyCondition($A::NameProperty, $Title)))
  foreach ($win in $A::RootElement.FindAll([Windows.Automation.TreeScope]::Children, $cond)) {
    $tab = $win.FindFirst([Windows.Automation.TreeScope]::Descendants, $isTab)
    if (-not $tab) { continue }
    $sel = $null
    if ($tab.TryGetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern, [ref]$sel)) { $sel.Select() }
    $h = [IntPtr]$win.Current.NativeWindowHandle
    if ([CsmFocus]::IsIconic($h)) { [void][CsmFocus]::ShowWindow($h, 9) } # SW_RESTORE
    [void][CsmFocus]::SetForegroundWindow($h)
    Write-Output 'ok'
    exit 0
  }
  Write-Output 'notfound'
  exit 3
} catch {
  Write-Output ("error {0}" -f ($_.Exception.Message -replace '\s+', ' ').Substring(0, [Math]::Min(80, ($_.Exception.Message -replace '\s+', ' ').Length)))
  exit 1
}
