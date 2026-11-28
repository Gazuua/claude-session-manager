# 자원 값 읽기 (SPEC 14.15 · 데몬이 띄워 두고 물어본다 · src/win/usage.js) — 읽기만 한다
#   표준 입력의 한 줄 = 요청 하나:  p = 프로세스 표 · g = GPU · 네트워크 (성능 카운터 · 1초 잰다)
#   답:  p → "#p <지금 ticks>" · 프로세스마다 한 줄 (pid · 부모 · 이름 · 메모리 · CPU 시간 · 뜬 시각) · "#end"
#        g → "#g <GPU %> <GPU 메모리> <받기 B/s> <보내기 B/s>" (탭으로 나눔 · 못 읽은 값은 -)
#   입력이 닫히면(데몬이 끝나거나 그만 보면) 같이 끝난다
#   프로세스를 끄지 않고 · 명령줄을 읽지 않는다 (이름 · 숫자만) · 파일을 쓰지 않고 · 바깥과 주고받지 않는다
# 매번 PowerShell 을 새로 띄우면 한 번에 0.24초 · 띄워 두면 0.06초 (FINDINGS 10.49)
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
$inv = [Globalization.CultureInfo]::InvariantCulture
$paths = '\GPU Engine(*engtype_3D)\Utilization Percentage', '\GPU Adapter Memory(*)\Dedicated Usage', '\Network Interface(*)\Bytes Received/sec', '\Network Interface(*)\Bytes Sent/sec'

while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  if ($line -eq 'p') {
    $sb = New-Object Text.StringBuilder
    [void]$sb.Append('#p ').Append([DateTime]::UtcNow.Ticks).Append("`n")
    foreach ($p in (Get-CimInstance Win32_Process -Property ProcessId, ParentProcessId, Name, WorkingSetSize, KernelModeTime, UserModeTime, CreationDate)) {
      $t = if ($p.CreationDate) { $p.CreationDate.ToFileTimeUtc() } else { 0 }
      [void]$sb.Append($p.ProcessId).Append("`t").Append($p.ParentProcessId).Append("`t").Append($p.Name).Append("`t").Append($p.WorkingSetSize).Append("`t").Append([uint64]$p.KernelModeTime + [uint64]$p.UserModeTime).Append("`t").Append($t).Append("`n")
    }
    [void]$sb.Append('#end')
    [Console]::Out.WriteLine($sb.ToString())
    [Console]::Out.Flush()
  }
  elseif ($line -eq 'g') {
    $u = 0.0; $m = 0.0; $rx = 0.0; $tx = 0.0
    $nu = 0; $nm = 0; $nn = 0
    $c = Get-Counter -Counter $paths
    if ($c) {
      foreach ($s in $c.CounterSamples) {
        if ($s.Path -like '*\utilization percentage') { $u += $s.CookedValue; $nu++ }
        elseif ($s.Path -like '*\dedicated usage') { $m += $s.CookedValue; $nm++ }
        elseif ($s.Path -like '*\bytes received/sec') { $rx += $s.CookedValue; $nn++ }
        elseif ($s.Path -like '*\bytes sent/sec') { $tx += $s.CookedValue }
      }
    }
    $f = @(
      $(if ($nu) { [Math]::Round($u, 1).ToString($inv) } else { '-' }),
      $(if ($nm) { ([int64]$m).ToString($inv) } else { '-' }),
      $(if ($nn) { ([int64]$rx).ToString($inv) } else { '-' }),
      $(if ($nn) { ([int64]$tx).ToString($inv) } else { '-' })
    )
    [Console]::Out.WriteLine("#g`t" + ($f -join "`t"))
    [Console]::Out.Flush()
  }
}
