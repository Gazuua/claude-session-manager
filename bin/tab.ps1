# 세션 매니저 셸 탭 (SPEC 10 · 사용자 요청 2026-11-18)
# 이 탭은 보통 PowerShell 7 이다. 여기에 얹는 것은 셋뿐이다
#   1. claude  인자 없이 치면 이 탭의 세션을 띄운다 (데몬이 정한 모델 · 같은 대화 — 무엇을 띄울지는 node bin\tab.js --step 이 직전 · 직후에 묻는다)
#              인자가 있으면 보통 claude 그대로 넘긴다
#   2. F24     데몬이 넣는 키 (키보드에 없는 키): 프롬프트가 비어 있을 때만 claude 를 실행한다
#              — 폰에서 꺼진 세션을 띄울 때 · 손으로 띄운 claude 를 데몬이 다시 띄울 때 · 탭을 닫을 때
#   3. 탭이 열리면 claude 를 한 번 띄운다
# claude 를 끝내면 평소 프롬프트다. 아무 명령이나 칠 수 있고, exit 를 치면 탭이 닫힌다.
# 프로세스를 끄거나 다른 콘솔에 입력하는 일은 여기서 하지 않는다 (test/safety.test.js)
param(
  [Parameter(Mandatory = $true)][string]$Slot,
  [Parameter(Mandatory = $true)][string]$Config,
  [Parameter(Mandatory = $true)][string]$Node,
  [switch]$NoStart
)

$global:CsmTab = @{
  Slot    = $Slot
  Config  = $Config
  Node    = $Node
  TabJs   = (Join-Path $PSScriptRoot 'tab.js')
  First   = $true   # 탭이 열리고 처음 띄우는 것 (데몬이 「재부팅 후 이어서 진행」을 볼 수 있게)
  Managed = $true   # 목록에서 빠지면 false — 그때부터 보통 탭
}

function global:claude {
  $t = $global:CsmTab
  if ($args.Count -gt 0 -or -not $t.Managed) {
    # 보통 claude (인자가 있음 · 또는 관리가 끝난 탭)
    $exe = Get-Command claude -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $exe) { Write-Error 'claude: command not found'; return }
    # 함수를 거치면 PowerShell 이 인자를 바꾼다: -- 가 사라지고 · a,b 가 둘로 쪼개지고 · -x:값 이 갈라진다 (2026-12-22 리뷰) → 그런 것이 든 줄만 친 글 그대로 다시 부른다
    #   다시 계산하면 안 되는 것(괄호 · 묶음 · 리다이렉션 · 여러 줄 · 이 함수 안에서 뜻이 달라지는 변수)이 있으면 전처럼 받은 인자로
    $s = [string]$MyInvocation.Statement
    $raw = $s -match '^claude\s' -and $s -match '\s--(\s|$)|,|\s-[^\s"'']+:' -and $s -notmatch '[(){}`>@&\r\n]|\$(args|input|_|PSItem|this|MyInvocation|PSScriptRoot|PSCommandPath|exe|s|t|raw|run|piped)\b'
    $piped = $MyInvocation.ExpectingInput
    if ($raw) {
      $run = [scriptblock]::Create($(if ($piped) { '$input | ' } else { '' }) + '& $exe.Source' + $s.Substring(6))
      if ($piped) { $input | & $run } else { & $run }
    }
    elseif ($piped) { $input | & $exe.Source @args }
    else { & $exe.Source @args }
    # 강제로 끝났으면(대시보드에서 끄기) claude 가 켜 둔 터미널 모드를 여기서 되돌린다 — 프롬프트가 뜬 뒤에 고치면 PSReadLine 이 옛 모드를 「원래 값」으로 적어 두었다가
    #   다음 명령부터 되살린다 (그 탭에서 Ctrl+C 가 안 먹었다 · 2026-12-22 리뷰 · FINDINGS 10.77)
    $code = $LASTEXITCODE
    if ($code -and $t.Managed) { & $t.Node $t.TabJs --tidy; $global:LASTEXITCODE = $code }
    return
  }
  $phase = if ($t.First) { 'start' } else { 'manual' }
  $t.First = $false
  $last = @() # 방금 끝난 claude (계획 번호 · 끝 코드 · 돈 시간)
  while ($true) {
    # 띄우기 직전 · 끝난 직후에만 도는 프로그램: 데몬에 묻고 띄울 것을 한 줄로 준다 (없으면 평소 프롬프트)
    #   끝나는 코드: 87 = 탭을 닫는다 · 88 = 목록에서 빠짐 · 89 = 목록에서 빠져 있음(아무것도 안 띄움)
    $line = & $t.Node $t.TabJs --slot $t.Slot --config $t.Config --step --phase $phase @last
    $code = $LASTEXITCODE
    if ($code -eq 87) {
      $Host.SetShouldExit(0)
      exit
    }
    if ($code -eq 88 -or $code -eq 89) {
      $t.Managed = $false
      if (Get-Module PSReadLine) { Remove-PSReadLineKeyHandler -Chord 'F24' -ErrorAction SilentlyContinue }
      if ($code -eq 89) { claude }
      return
    }
    if ($code -ne 0 -or -not $line) { return }
    $p = $line | Select-Object -Last 1 | ConvertFrom-Json
    # 그 claude 에만 줄 환경 변수 · 폴더 — 끝나면 되돌린다 (이 셸은 보통 PowerShell 이다)
    $old = @{}
    $names = @($p.set.PSObject.Properties | ForEach-Object Name) + @($p.unset)
    foreach ($k in $names) { if (Test-Path -LiteralPath "Env:$k") { $old[$k] = (Get-Item -LiteralPath "Env:$k").Value } }
    $argv = @($p.args | ForEach-Object { [string]$_ })
    $PSNativeCommandArgumentPassing = 'Standard' # 이 함수 안에서만 — 따옴표가 든 인자(--settings 의 JSON)가 그대로 가게
    $PSNativeCommandUseErrorActionPreference = $false
    $code = -1
    $clock = [Diagnostics.Stopwatch]::StartNew()
    try {
      foreach ($k in $p.set.PSObject.Properties) { Set-Item -LiteralPath "Env:$($k.Name)" -Value $k.Value }
      foreach ($k in $p.unset) { Remove-Item -LiteralPath "Env:$k" -ErrorAction SilentlyContinue }
      Push-Location -LiteralPath $p.cwd
      try { & $p.exe @argv; $code = $LASTEXITCODE } finally { Pop-Location }
    }
    catch { Write-Host "Session Manager · claude 실행 실패: $($_.Exception.Message)" }
    finally {
      foreach ($k in $names) { if ($old.ContainsKey($k)) { Set-Item -LiteralPath "Env:$k" -Value $old[$k] } else { Remove-Item -LiteralPath "Env:$k" -ErrorAction SilentlyContinue } }
    }
    $last = @('--launch', [string]$p.launch, '--code', [string]$code, '--ms', [string]$clock.ElapsedMilliseconds)
    $phase = 'exit'
  }
}

if (Get-Module PSReadLine) {
  Set-PSReadLineKeyHandler -Chord 'F24' -BriefDescription 'SessionManagerStart' -Description 'Session manager: run claude in this tab when the prompt is empty (key sent by the daemon)' -ScriptBlock {
    if (-not $global:CsmTab.Managed) { return }
    $line = $null
    $cursor = $null
    [Microsoft.PowerShell.PSConsoleReadLine]::GetBufferState([ref]$line, [ref]$cursor)
    if ($line.Length -gt 0) {
      # 사용자가 무언가 치는 중 → 건드리지 않는다
      # 다만 터미널이 보낸 마우스 · 포커스 보고 조각뿐이면 지우고 띄운다 — 강제로 끝난 claude 가 켜 둔 모드가 남아 쳐진 글이다 (사람이 치지 않는다 · FINDINGS 10.75)
      if ($line -notmatch '^(\e?\[<\d+;\d+;\d+[Mm]|\e?\[[IO])+$') { return }
      [Microsoft.PowerShell.PSConsoleReadLine]::Delete(0, $line.Length)
    }
    [Microsoft.PowerShell.PSConsoleReadLine]::Insert('claude')
    [Microsoft.PowerShell.PSConsoleReadLine]::AcceptLine()
  }
}

if (-not $NoStart) { claude }
