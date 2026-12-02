# 자원 값 읽기 (SPEC 14.15 · 데몬이 띄워 두고 물어본다 · src/win/usage.js) — 읽기만 한다
#   표준 입력의 한 줄 = 요청 하나:  p = 프로세스 표 · g = GPU · 네트워크 (성능 카운터 · 지난번에 읽은 것과의 차 — 기다리지 않는다)
#   답:  p → "#p <지금 ticks>" · 프로세스마다 한 줄 (pid · 부모 · 이름 · 메모리 · CPU 시간 · 뜬 시각) · "#end"
#        g → "#g <GPU %> <GPU 메모리> <받기 B/s> <보내기 B/s>" (탭으로 나눔 · 못 읽은 값은 -)
#   입력이 닫히면(데몬이 끝나거나 그만 보면) 같이 끝난다
#   프로세스를 끄지 않고 · 명령줄을 읽지 않는다 (이름 · 숫자만) · 파일을 쓰지 않고 · 바깥과 주고받지 않는다
# 매번 PowerShell 을 새로 띄우면 한 번에 0.24초 · 띄워 두면 0.06초 (FINDINGS 10.49) → 프로세스 표를 NtQuerySystemInformation 한 번으로 읽어 0.006초 (WMI 를 안 깨운다 · 2026-12-02 리뷰)
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
$inv = [Globalization.CultureInfo]::InvariantCulture
$pg = $null; $pn = $null; $pt = [DateTime]::MinValue

# 프로세스 표 = NtQuerySystemInformation(SystemProcessInformation) 한 번 — Win32_Process 가 안에서 읽는 것과 같은 값 · 프로세스 핸들을 열지 않는다
#   WMI 로 읽으면 1초마다 이 PowerShell 과 WmiPrvSE 가 함께 코어 하나의 6 ~ 13% 를 썼다 (리뷰 2026-12-02 · bin#3)
#   뜰 때 한 번 컴파일 (Add-Type · 임시 폴더에서 하고 지운다) · 못 하면 (또는 못 읽으면) 전처럼 WMI 로 · 뜬 시각은 WMI 처럼 µs 에서 버린다 (FINDINGS 10.68)
#   잰 것 (따로 띄운 5.1 · 프로세스 약 350개): 한 번 80ms → 6ms · CPU 약 100ms (PowerShell 25 + WmiPrvSE 70) → 7ms · 첫 답(뜨기 + 컴파일) 0.25초
$fast = $false
try {
  Add-Type -ErrorAction Stop -TypeDefinition @'
using System;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Text;
public static class CsmProcTable {
  [DllImport("ntdll.dll")] static extern int NtQuerySystemInformation(int cls, IntPtr buf, int len, out int need);
  // SYSTEM_PROCESS_INFORMATION 앞부분 (64 · 32비트 모두 — 자리는 마샬러가 맞춘다)
  [StructLayout(LayoutKind.Sequential)]
  struct Spi {
    public uint Next, Threads;
    public long WsPrivate;
    public uint HardFaults, ThreadsHigh;
    public ulong Cycles;
    public long Create, User, Kernel;
    public ushort NameLen, NameMax;
    public IntPtr Name;
    public int Priority;
    public IntPtr Pid, Parent;
    public uint Handles, Session;
    public UIntPtr Key, PeakVirtual, Virtual;
    public uint Faults;
    public UIntPtr PeakWs, Ws;
  }
  static IntPtr buf = IntPtr.Zero;
  static int size = 1 << 20;
  // 프로세스마다 한 줄: pid · 부모 · 이름 · 메모리 · CPU 시간(100ns) · 뜬 시각(FILETIME) — 탭으로 나눔 · 못 읽으면 null
  public static string Read() {
    for (int i = 0; ; i++) {
      if (buf == IntPtr.Zero) buf = Marshal.AllocHGlobal(size);
      int need;
      int st = NtQuerySystemInformation(5, buf, size, out need);
      if (st == 0) break;
      Marshal.FreeHGlobal(buf);
      buf = IntPtr.Zero;
      if (st != unchecked((int)0xC0000004) || i >= 3) return null; // 자리가 모자랄 때만 넓혀서 다시
      size = Math.Max(size * 2, need + (1 << 16));
    }
    CultureInfo inv = CultureInfo.InvariantCulture;
    StringBuilder sb = new StringBuilder(64 * 1024);
    long at = 0;
    for (;;) {
      Spi s = (Spi)Marshal.PtrToStructure(new IntPtr(buf.ToInt64() + at), typeof(Spi));
      long pid = s.Pid.ToInt64();
      string name = s.NameLen > 0 ? Marshal.PtrToStringUni(s.Name, s.NameLen / 2) : pid == 0 ? "System Idle Process" : pid == 4 ? "System" : "";
      sb.Append(pid.ToString(inv)).Append('\t').Append(s.Parent.ToInt64().ToString(inv)).Append('\t').Append(name).Append('\t')
        .Append(s.Ws.ToUInt64().ToString(inv)).Append('\t').Append(((ulong)s.Kernel + (ulong)s.User).ToString(inv)).Append('\t')
        .Append((s.Create - s.Create % 10).ToString(inv)).Append('\n');
      if (s.Next == 0) break;
      at += s.Next;
    }
    return sb.ToString();
  }
}
'@
  $fast = $true
} catch { }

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
    $rows = if ($fast) { [CsmProcTable]::Read() } else { $null }
    if ($null -ne $rows) { [void]$sb.Append($rows) }
    else {
      foreach ($p in (Get-CimInstance Win32_Process -Property ProcessId, ParentProcessId, Name, WorkingSetSize, KernelModeTime, UserModeTime, CreationDate)) {
        $t = if ($p.CreationDate) { $p.CreationDate.ToFileTimeUtc() } else { 0 }
        [void]$sb.Append($p.ProcessId).Append("`t").Append($p.ParentProcessId).Append("`t").Append($p.Name).Append("`t").Append($p.WorkingSetSize).Append("`t").Append([uint64]$p.KernelModeTime + [uint64]$p.UserModeTime).Append("`t").Append($t).Append("`n")
      }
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
