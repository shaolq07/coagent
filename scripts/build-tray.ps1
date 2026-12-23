param(
    [Parameter(Mandatory = $true)]
    [ValidateNotNullOrEmpty()]
    [string] $OutDir
)

$ErrorActionPreference = 'Stop'
if ($OutDir -notmatch '^([a-zA-Z]:[\\/]|\\\\)') {
    throw 'Provide an absolute Windows output path.'
}
$out = [IO.Path]::GetFullPath($OutDir)
$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path -LiteralPath $compiler -PathType Leaf)) {
    throw 'Install the 64-bit .NET Framework compiler before building CoAgent.'
}
[void][IO.Directory]::CreateDirectory($out)
$source = Join-Path $PSScriptRoot 'Tray.cs'
$target = Join-Path $out 'CoAgent.exe'
$icon = Join-Path $out ([IO.Path]::GetRandomFileName() + '.ico')
Add-Type -AssemblyName System.Drawing

function New-CoAgentRoundedPath([int] $x, [int] $y, [int] $width, [int] $height, [int] $diameter) {
    $path = [Drawing.Drawing2D.GraphicsPath]::new()
    $right = $x + $width - $diameter
    $bottom = $y + $height - $diameter
    $path.AddArc($x, $y, $diameter, $diameter, 180, 90)
    $path.AddArc($right, $y, $diameter, $diameter, 270, 90)
    $path.AddArc($right, $bottom, $diameter, $diameter, 0, 90)
    $path.AddArc($x, $bottom, $diameter, $diameter, 90, 90)
    $path.CloseFigure()
    return $path
}

# Draw each size directly for a transparent edge and legible small tray icons.
function New-CoAgentIconPng([int] $size) {
    $image = [Drawing.Bitmap]::new($size, $size)
    $g = [Drawing.Graphics]::FromImage($image)
    $ground = [Drawing.SolidBrush]::new([Drawing.ColorTranslator]::FromHtml('#063F40'))
    $gap = [Drawing.Pen]::new($ground, 34)
    $white = [Drawing.Pen]::new([Drawing.ColorTranslator]::FromHtml('#EBFFF9'), 19)
    $mint = [Drawing.Pen]::new([Drawing.ColorTranslator]::FromHtml('#4EE7BB'), 19)
    $background = New-CoAgentRoundedPath 4 4 248 248 120
    $left = New-CoAgentRoundedPath -100 -39 116 78 78
    $right = New-CoAgentRoundedPath -16 -39 116 78 78
    $stream = [IO.MemoryStream]::new()
    try {
        $g.SmoothingMode = [Drawing.Drawing2D.SmoothingMode]::AntiAlias
        $g.PixelOffsetMode = [Drawing.Drawing2D.PixelOffsetMode]::Half
        $g.ScaleTransform($size / 256.0, $size / 256.0)
        $g.FillPath($ground, $background)
        $g.TranslateTransform(128, 128)
        $g.RotateTransform(-42)
        $g.DrawPath($white, $left)
        $g.DrawPath($gap, $right)
        $g.DrawPath($mint, $right)
        $g.SetClip([Drawing.Rectangle]::new(-40, -65, 80, 65))
        $g.DrawPath($gap, $left)
        $g.DrawPath($white, $left)
        $image.Save($stream, [Drawing.Imaging.ImageFormat]::Png)
        return ,$stream.ToArray()
    } finally {
        foreach ($item in @($stream, $g, $image, $gap, $white, $mint, $background, $left, $right, $ground)) {
            $item.Dispose()
        }
    }
}

function Write-CoAgentIcon([string] $path) {
    $sizes = @(16, 20, 24, 32, 40, 48, 64, 128, 256)
    $images = [IO.MemoryStream]::new()
    $writer = [IO.BinaryWriter]::new([IO.File]::Open($path, [IO.FileMode]::CreateNew))
    try {
        $writer.Write([uint16]0)
        $writer.Write([uint16]1)
        $writer.Write([uint16]$sizes.Count)
        foreach ($size in $sizes) {
            $bytes = New-CoAgentIconPng $size
            $writer.Write([byte]($size % 256))
            $writer.Write([byte]($size % 256))
            $writer.Write([uint16]0)
            $writer.Write([uint16]1)
            $writer.Write([uint16]32)
            $writer.Write([uint32]$bytes.Length)
            $writer.Write([uint32](6 + 16 * $sizes.Count + $images.Length))
            $images.Write($bytes, 0, $bytes.Length)
        }
        $writer.Write($images.ToArray())
    } finally {
        $writer.Dispose()
        $images.Dispose()
    }
}

try {
    Write-CoAgentIcon $icon
    & $compiler '/nologo' '/target:winexe' '/optimize+' '/codepage:65001' `
        '/reference:System.Windows.Forms.dll' '/reference:System.Drawing.dll' `
        "/win32icon:$icon" "/out:$target" $source
    if ($LASTEXITCODE -ne 0) { throw "Tray compilation failed ($LASTEXITCODE)." }
} finally {
    if (Test-Path -LiteralPath $icon -PathType Leaf) { Remove-Item -LiteralPath $icon }
}
