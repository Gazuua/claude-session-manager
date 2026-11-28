# 자원 값 읽기 (SPEC 14.15 · 데몬이 띄워 두고 물어본다 · src/win/usage.js) — 읽기만 한다
#   표준 입력의 한 줄 = 요청 하나:  p = 프로세스 표 · g = GPU · 네트워크 (성능 카운터 · 지난번에 읽은 것과의 차 — 기다리지 않는다)
#   답:  p → "#p <지금 ticks>" · 프로세스마다 한 줄 (pid · 부모 · 이름 · 메모리 · CPU 시간 · 뜬 시각) · "#end"
#        g → "#g <GPU %> <GPU 메모리> <받기 B/s> <보내기 B/s>" (탭으로 나눔 · 못 읽은 값은 -)
#   입력이 닫히면(데몬이 끝나거나 그만 보면) 같이 끝난다
#   프로세스를 끄지 않고 · 명령줄을 읽지 않는다 (이름 · 숫자만) · 파일을 쓰지 않고 · 바깥과 주고받지 않는다
# 매번 PowerShell 을 새로 띄우면 한 번에 0.24초 · 띄워 두면 0.06초 (FINDINGS 10.49)
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
$inv = [Globalization.CultureInfo]::InvariantCulture
$pg = $null; $pn = $null; $pt = [DateTime]::MinValue

# 성능 카운터 묶음 하나를 통째로 읽는다 (없으면 $null · 이름은 영어 그대로 — .NET 은 표시 언어를 타지 않는다)
function Read-Cat($name) {
  try { return (New-Object Diagnostics.PerformanceCounterCategory $name).ReadCategory() } catch { return $null }
}
# 두 번 읽은 것 사이의 값을 더한다 (둘 다에 있는 것만 · $like = 이름 거르기) → 합 · 못 읽으면 $null
function Sum-Rate($old, $new, $counter, $like) {
  if (-not $old -or -not $new) { return $null }
  $a = $old[$counter]; $b = $new[$counter]
  if (-not $a -or -not $b) { return $null }
  $s = 0.0
  foreach ($k in $b.Keys) {
    if ($like -and ($k -notlike $like)) { continue }
    if ($a.Contains($k)) { $s += [Diagnostics.CounterSample]::Calculate($a[$k].Sample, $b[$k].Sample) }
  }
  return $s
}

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
    # 지난번에 읽은 것이 없거나 오래됐으면(10초) 지금 두 번 읽는다 — 오래 묵은 평균을 지금 값처럼 내놓지 않게
    $now = [DateTime]::UtcNow
    if (-not $pg -or ($now - $pt).TotalSeconds -gt 10) {
      $pg = Read-Cat 'GPU Engine'; $pn = Read-Cat 'Network Interface'
      Start-Sleep -Milliseconds 250
    }
    $g = Read-Cat 'GPU Engine'; $n = Read-Cat 'Network Interface'; $m = Read-Cat 'GPU Adapter Memory'
    $u = Sum-Rate $pg $g 'Utilization Percentage' '*engtype_3D'
    $rx = Sum-Rate $pn $n 'Bytes Received/sec' $null
    $tx = Sum-Rate $pn $n 'Bytes Sent/sec' $null
    $mem = $null
    if ($m -and $m['Dedicated Usage']) { $mem = 0.0; foreach ($k in $m['Dedicated Usage'].Keys) { $mem += $m['Dedicated Usage'][$k].RawValue } }
    $pg = $g; $pn = $n; $pt = [DateTime]::UtcNow
    $f = @(
      $(if ($null -ne $u) { [Math]::Round([Math]::Max(0, $u), 1).ToString($inv) } else { '-' }),
      $(if ($null -ne $mem) { ([int64]$mem).ToString($inv) } else { '-' }),
      $(if ($null -ne $rx) { ([int64][Math]::Max(0, $rx)).ToString($inv) } else { '-' }),
      $(if ($null -ne $tx) { ([int64][Math]::Max(0, $tx)).ToString($inv) } else { '-' })
    )
    [Console]::Out.WriteLine("#g`t" + ($f -join "`t"))
    [Console]::Out.Flush()
  }
}
