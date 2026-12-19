# FieldTrack vector master. Run from Windows PowerShell, no design tools required.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$orange = [Drawing.ColorTranslator]::FromHtml('#C2410C')
$white = [Drawing.Color]::White
$clear = [Drawing.Color]::Transparent
$pin = [Drawing.Drawing2D.GraphicsPath]::new()
$pin.AddArc(270, 207, 460, 460, 180, 180)
$pin.AddBezier(730, 437, 730, 562, 597, 711, 521, 783)
$pin.AddBezier(521, 783, 509, 795, 491, 795, 479, 783)
$pin.AddBezier(479, 783, 403, 711, 270, 562, 270, 437)
$pin.CloseFigure()

function Write-BrandAsset($Name, $Size, $Scale, $Fill, $Background) {
    $bitmap = [Drawing.Bitmap]::new($Size, $Size)
    $canvas = [Drawing.Graphics]::FromImage($bitmap)
    $brush = [Drawing.SolidBrush]::new($Fill)
    $tick = [Drawing.Pen]::new($Background, 65)
    try {
        $canvas.Clear($Background)
        $canvas.SmoothingMode = 'AntiAlias'
        if ($Background.A -eq 0) { $canvas.CompositingMode = 'SourceCopy' }
        $canvas.TranslateTransform($Size / 2, $Size / 2)
        $canvas.ScaleTransform($Size * $Scale / 1000, $Size * $Scale / 1000)
        $canvas.TranslateTransform(-500, -500)
        $canvas.FillPath($brush, $pin)
        $tick.StartCap = $tick.EndCap = 'Round'
        $tick.LineJoin = 'Round'
        $canvas.DrawLines($tick, [Drawing.Point[]]@(
            [Drawing.Point]::new(388, 438), [Drawing.Point]::new(464, 514), [Drawing.Point]::new(614, 364)
        ))
        $bitmap.Save((Join-Path $PSScriptRoot "../assets/$Name.png"), [Drawing.Imaging.ImageFormat]::Png)
    } finally {
        $tick.Dispose()
        $brush.Dispose()
        $canvas.Dispose()
        $bitmap.Dispose()
    }
}

Write-BrandAsset icon 1024 1.22 $white $orange
Write-BrandAsset android-icon-foreground 1024 1 $white $clear
Write-BrandAsset android-icon-monochrome 1024 1 $white $clear
Write-BrandAsset splash-icon 1024 1 $orange $clear
Write-BrandAsset play-icon 512 1.22 $white $orange
$pin.Dispose()
