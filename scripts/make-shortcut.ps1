# Create a desktop shortcut for the packaged app.
# ASCII only on purpose: PowerShell 5.1 reads BOM-less UTF-8 as ANSI,
# so Chinese literals here would turn into mojibake and break parsing.
# The shortcut name is taken from the exe file name, never hard-coded here.

param(
  # Packaging output directory; defaults to ../dist2 relative to this script.
  [string]$Root = (Join-Path (Split-Path -Parent $PSScriptRoot) 'dist2')
)

$exe = Get-ChildItem -LiteralPath $Root -Recurse -Filter *.exe -ErrorAction SilentlyContinue |
  Where-Object { $_.Length -gt 500KB } |
  Sort-Object Length -Descending |
  Select-Object -First 1

if (-not $exe) { Write-Output 'NO_EXE_FOUND'; exit 1 }

$desktop = [Environment]::GetFolderPath('Desktop')
$name = [IO.Path]::GetFileNameWithoutExtension($exe.FullName)
$lnk = Join-Path $desktop ($name + '.lnk')

$shell = New-Object -ComObject WScript.Shell
$s = $shell.CreateShortcut($lnk)
$s.TargetPath = $exe.FullName
$s.WorkingDirectory = $exe.DirectoryName
$s.IconLocation = $exe.FullName + ',0'
$s.Save()

Write-Output ("target   : " + $exe.FullName)
Write-Output ("size     : " + [math]::Round($exe.Length / 1MB, 1) + " MB")
Write-Output ("shortcut : " + $lnk)
Write-Output ("exists   : " + (Test-Path -LiteralPath $lnk))
