# A window with a photo of a gold ring in it, for her to find something in.
# -Small: as big as a picture in a web shop. -When: the window is empty until that file is there.
param([switch]$Small, [string]$When)
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$photo = New-Object Drawing.Bitmap 640, 440
$g = [Drawing.Graphics]::FromImage($photo)
$g.SmoothingMode = 'AntiAlias'
$cloth = New-Object Drawing.Drawing2D.LinearGradientBrush ([Drawing.Rectangle]::new(0, 0, 640, 440)), ([Drawing.Color]::FromArgb(38, 62, 84)), ([Drawing.Color]::FromArgb(58, 88, 112)), 60
$g.FillRectangle($cloth, 0, 0, 640, 440)
$shadow = New-Object Drawing.SolidBrush ([Drawing.Color]::FromArgb(70, 0, 0, 0))
$g.FillEllipse($shadow, 232, 142, 200, 200)
$gold = New-Object Drawing.Drawing2D.LinearGradientBrush ([Drawing.Rectangle]::new(210, 110, 200, 200)), ([Drawing.Color]::White), ([Drawing.Color]::Black), 50
$blend = New-Object Drawing.Drawing2D.ColorBlend 6
$blend.Colors = [Drawing.Color]::FromArgb(255, 246, 200), [Drawing.Color]::FromArgb(240, 190, 50), [Drawing.Color]::FromArgb(255, 250, 220), [Drawing.Color]::FromArgb(214, 158, 30), [Drawing.Color]::FromArgb(150, 98, 14), [Drawing.Color]::FromArgb(250, 214, 96)
$blend.Positions = 0, 0.2, 0.38, 0.6, 0.82, 1
$gold.InterpolationColors = $blend
$g.FillEllipse($gold, 220, 120, 190, 190)
$g.Dispose()
$form = New-Object Windows.Forms.Form -Property @{ Text = 'Holiday photos'; StartPosition = 'Manual'; Location = '160,120'; ClientSize = '760,560'; BackColor = 'White' }
$box = New-Object Windows.Forms.PictureBox -Property @{ Image = $photo; Location = '60,60'; Size = '640,440' }
if ($Small) { $box.SizeMode = 'StretchImage'; $box.Size = '262,180' }
$form.Controls.Add($box)
if ($When) {
  $box.Visible = $false
  $clock = New-Object Windows.Forms.Timer -Property @{ Interval = 200 }
  $clock.Add_Tick({ if (Test-Path $When) { $box.Visible = $true; $clock.Stop() } })
  $clock.Start()
}
[Windows.Forms.Application]::Run($form)
