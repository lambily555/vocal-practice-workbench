param(
  [Parameter(Mandatory)][string]$Runtime,
  [Parameter(Mandatory)][string]$OutputDirectory
)

$ErrorActionPreference = 'Stop'
$source = Split-Path -Parent $PSScriptRoot
$stage = Join-Path $OutputDirectory 'VocalPractice'
$app = Join-Path $stage 'app'
New-Item -ItemType Directory -Force -Path $app | Out-Null
foreach ($file in @('main.cjs', 'preload.cjs', 'take-store.cjs', 'index.html', 'style.css',
    'app.js', 'peak-guard.js', 'pitch.js', 'review.js', 'web-store.js', '练唱工作台.ico')) {
  Copy-Item -LiteralPath (Join-Path $source $file) -Destination $app
}
Copy-Item -LiteralPath (Join-Path $source 'models') -Destination $app -Recurse
Copy-Item -LiteralPath $Runtime -Destination (Join-Path $stage 'electron') -Recurse
[IO.File]::WriteAllLines((Join-Path $stage '启动练唱.cmd'), @(
  '@echo off',
  'start "" "%~dp0electron\electron.exe" "%~dp0app\main.cjs" --create-desktop-shortcut'
), [Text.Encoding]::ASCII)
@'
将整个 ZIP 解压到可写目录，双击「启动练唱.cmd」打开应用并创建桌面快捷方式。
升级时退出应用，再将新版覆盖解压到原来的 VocalPractice 目录。
请保留 app\本地数据，录制副本保存在这里。
'@ | Set-Content -LiteralPath (Join-Path $stage '使用说明.txt') -Encoding utf8

$zip = Join-Path $OutputDirectory 'VocalPractice-Windows-x64-test.zip'
[IO.Compression.ZipFile]::CreateFromDirectory(
  $stage, $zip, [IO.Compression.CompressionLevel]::Optimal, $true
)
$archive = [IO.Compression.ZipFile]::OpenRead($zip)
try {
  if ($archive.Entries.FullName | Where-Object { $_ -match '本地数据|\.take(?:\.tmp)?$' }) {
    throw 'The package contains recording data'
  }
} finally {
  $archive.Dispose()
}
