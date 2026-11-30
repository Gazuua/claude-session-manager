# 세션 탭으로 가기 (SPEC 14.7 · 사용자 승인 2026-11-28) — 데몬이 부른다 (win/focus.js · 트레이가 알림 · 메뉴를 눌렀을 때)
#   powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File bin\focus-tab.ps1 -Title <슬롯 이름> [-NameB64 <세션 이름 base64>] [-WtPid <WindowsTerminal pid>]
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
  [Parameter(Mandatory = $true)][ValidatePattern('^[A-Za-z0-9_-]{1,40}$')][string]$Title,
  [ValidatePattern('^[A-Za-z0-9+/=]{0,700}$')][string]$NameB64 = '',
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
  $Name = ''
  if ($NameB64) { $Name = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($NameB64)) }
  $isTab = New-Object Windows.Automation.PropertyCondition($A::ControlTypeProperty, [Windows.Automation.ControlType]::TabItem)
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
  if ($hit) {
    $win = $hit[0]
    $tab = $hit[1]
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
