# Backup harian SIGAP: database + storage + sesi WhatsApp.
$ErrorActionPreference = 'Stop'
$root = 'C:\sigap'
$stamp = Get-Date -Format 'yyyyMMdd-HHmm'
$target = Join-Path $root "data\backup\sigap-$stamp"
New-Item -ItemType Directory -Force -Path $target | Out-Null

foreach ($file in @('app.db', 'app.db-wal', 'app.db-shm')) {
  $source = Join-Path $root "data\$file"
  if (Test-Path $source) { Copy-Item $source (Join-Path $target $file) -Force }
}

$storage = Join-Path $root 'storage'
if (Test-Path $storage) { Copy-Item $storage (Join-Path $target 'storage') -Recurse -Force }

$session = Join-Path $root 'data\wa-session'
if (Test-Path $session) { Copy-Item $session (Join-Path $target 'wa-session') -Recurse -Force }

$backupRoot = Join-Path $root 'data\backup'
Get-ChildItem $backupRoot -Directory |
  Where-Object { $_.Name -like 'sigap-*' -and $_.CreationTime -lt (Get-Date).AddDays(-7) } |
  ForEach-Object { Remove-Item $_.FullName -Recurse -Force }
