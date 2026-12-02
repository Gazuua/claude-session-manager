# PC 트레이: 아이콘 · 메뉴 만들기 · 배율 (실제 트레이 · -Render 가 같이 씀)
#   bin/tray.ps1 이 점 소싱한다 (같은 스코프 — 변수 · 함수가 tray.ps1 의 것과 같다 · $PSScriptRoot 대신 $trayDir) · 함수 · 변수만 (exit 없음)
# (UTF-8 BOM: Windows PowerShell 5.1 이 한글을 바르게 읽게)

function Read-Image($path) { [Drawing.Image]::FromStream((New-Object IO.MemoryStream(, [IO.File]::ReadAllBytes($path)))) } # 파일을 잡고 있지 않게
function New-Dot($hex) {
  $b = New-Object Drawing.Bitmap($sz, $sz)
  $g = [Drawing.Graphics]::FromImage($b)
  $g.SmoothingMode = 'AntiAlias'
  $d = [Math]::Round($sz / 2)
  $o = ($sz - $d) / 2
  $br = New-Object Drawing.SolidBrush([Drawing.ColorTranslator]::FromHtml($hex))
  $g.FillEllipse($br, [single]$o, [single]$o, [single]$d, [single]$d)
  $br.Dispose()
  $g.Dispose()
  $b
}
$icoOnPath = Join-Path $trayDir 'csm-tray.ico'
$icoOffPath = Join-Path $trayDir 'csm-tray-off.ico'
# 크기는 주 화면의 지금 배율로 (알림 영역 · 메뉴 · 알림 창이 거기 있다) — 바뀌었으면 다시 만든다 (→ $true · Sync-Dpi 가 떠 있는 메뉴에 입힌다)
#   줄 아이콘 = 16 × 배율 에 가장 가까운 것 (같으면 작은 것 · 그 크기의 PNG 를 그대로 — 늘이지 않음) · 글자 10pt 는 픽셀로 (포인트면 프로세스가 뜰 때의 배율로 굳는다)
$script:dpi = 0
function Set-Dpi {
  $now = [CSMTray.Win]::Dpi()
  if ($now -eq $script:dpi) { return $false }
  $script:dpi = $now
  $want = 16 * $now / 96
  $script:sz = 16, 20, 24, 32 | Sort-Object { [Math]::Abs($_ - $want) }, { $_ } | Select-Object -First 1
  $script:icons = @{}
  foreach ($n in 'home', 'clock', 'refresh', 'play', 'power', 'sync', 'list') { $script:icons[$n] = Read-Image (Join-Path $trayDir "$n-$($script:sz).png") }
  $script:dots = @{ green = (New-Dot $GREEN); red = (New-Dot $RED); pen = (New-Dot $PEN); gray = (New-Dot $GRAY) }
  $s16 = [int][Math]::Round(16 * $now / 96)
  $script:small = New-Object Drawing.Size($s16, $s16)
  $script:icoOn = New-Object Drawing.Icon($icoOnPath, $script:small)
  $script:icoOff = New-Object Drawing.Icon($icoOffPath, $script:small)
  $script:font = New-Object Drawing.Font([Drawing.SystemFonts]::MenuFont.FontFamily, [single](10 * $now / 72), [Drawing.GraphicsUnit]::Pixel)
  $script:pad = [Math]::Round(3 * $now / 96)
  $true
}

function New-Menu($model) {
  $menu = New-Object Windows.Forms.ContextMenuStrip
  $menu.Renderer = New-Object CSMTray.Renderer
  $menu.ImageScalingSize = New-Object Drawing.Size($sz, $sz)
  $menu.Font = $font
  $items = @{}
  foreach ($m in $model) {
    if ($m.id -eq '-') { [void]$menu.Items.Add((New-Object Windows.Forms.ToolStripSeparator)); continue }
    $it = New-Object Windows.Forms.ToolStripMenuItem($m.text)
    $it.Name = $m.id
    $it.Image = if ($m.dot) { $dots[$m.dot] } else { $icons[$m.icon] }
    $it.ImageScaling = 'None'
    $it.Enabled = $m.on
    $it.Available = $m.vis
    $it.Padding = New-Object Windows.Forms.Padding(0, $pad, 0, $pad)
    if ($m.status) { $it.Tag = 'status' }
    if ($m.id -eq 'ses') {
      # 세션 목록 (메뉴를 열 때 데몬에서 받는다) — 비어 있어도 화살표가 보이게 자리 하나
      $it.DropDown.Renderer = New-Object CSMTray.Renderer
      $it.DropDown.ImageScalingSize = New-Object Drawing.Size($sz, $sz)
      $it.DropDown.Font = $font
      $ph = New-Object Windows.Forms.ToolStripMenuItem('…')
      $ph.Enabled = $false
      [void]$it.DropDownItems.Add($ph)
      $it.DropDown.add_Opened({ param($d) [CSMTray.Win]::Round($d.Handle) })
    }
    [void]$menu.Items.Add($it)
    $items[$m.id] = $it
  }
  $menu, $items
}
function Set-Menu($items, $model) {
  foreach ($m in $model) {
    if ($m.id -eq '-') { continue }
    $it = $items[$m.id]
    if ($it.Text -ne $m.text) { $it.Text = $m.text }
    if ($it.Enabled -ne $m.on) { $it.Enabled = $m.on }
    if ($it.Available -ne $m.vis) { $it.Available = $m.vis }
    if ($m.dot -and $it.Image -ne $dots[$m.dot]) { $it.Image = $dots[$m.dot] }
  }
}
