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
$icon = Join-Path $out 'CoAgent.ico'
if (-not (Test-Path -LiteralPath $icon -PathType Leaf)) {
    throw 'Missing CoAgent.ico. Run npm run package:win to build the shared icon first.'
}
& $compiler '/nologo' '/target:winexe' '/optimize+' '/codepage:65001' `
    '/reference:System.Windows.Forms.dll' '/reference:System.Drawing.dll' '/reference:System.Security.dll' `
    "/win32icon:$icon" "/out:$target" $source
if ($LASTEXITCODE -ne 0) { throw "Tray compilation failed ($LASTEXITCODE)." }
