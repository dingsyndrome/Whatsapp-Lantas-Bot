# Backup harian SIGAP (database + foto + sesi WhatsApp).
#
# Pemakaian:
#   .\scripts\backup-local.ps1                  # simpan ke data\backup
#   .\scripts\backup-local.ps1 -KeepDays 14     # simpan 14 hari terakhir
#
# Dijalankan otomatis oleh Task Scheduler "SIGAP Backup" pukul 02:00.

param(
  [int]$KeepDays = 7
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$stamp = Get-Date -Format 'yyyyMMdd-HHmm'
$target = Join-Path $root "data\backup\sigap-$stamp"

New-Item -ItemType Directory -Force -Path $target | Out-Null

# Database SQLite (sertakan -wal dan -shm agar konsisten)
foreach ($file in @('app.db', 'app.db-wal', 'app.db-shm')) {
  $source = Join-Path $root "data\$file"
  if (Test-Path $source) {
    Copy-Item $source (Join-Path $target $file) -Force
  }
}

# Foto Timemark dan dokumen Sprin
$storage = Join-Path $root 'storage'
if (Test-Path $storage) {
  Copy-Item $storage (Join-Path $target 'storage') -Recurse -Force
}

Write-Output "Backup dibuat: $target"

# Hapus backup lebih tua dari KeepDays
$backupRoot = Join-Path $root 'data\backup'
Get-ChildItem $backupRoot -Directory |
  Where-Object { $_.Name -like 'sigap-*' -and $_.CreationTime -lt (Get-Date).AddDays(-$KeepDays) } |
  ForEach-Object {
    Remove-Item $_.FullName -Recurse -Force
    Write-Output "Backup lama dihapus: $($_.Name)"
  }
