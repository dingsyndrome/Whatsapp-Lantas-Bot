# Jalankan SIGAP mode produksi di laptop ini (tanpa Docker).
#
# Dipakai manual maupun oleh Task Scheduler "SIGAP Auto Start".
# Skrip menolak jalan bila server sudah aktif di port yang sama.

param(
  [int]$Port = 3000
)

$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
Set-Location $root

# Sudah berjalan? Jangan buat instance kedua (menyebabkan sesi WhatsApp bentrok).
$existing = Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue
if ($existing) {
  Write-Output "SIGAP sudah berjalan di port $Port (PID $($existing[0].OwningProcess)). Tidak menjalankan ulang."
  return
}

$node = 'C:\Program Files\nodejs\node.exe'
if (-not (Test-Path $node)) { $node = (Get-Command node).Source }

$env:NODE_ENV = 'production'
$env:PORT = "$Port"
$env:TEMP = Join-Path $root '.tmp-build'
$env:TMP = $env:TEMP
New-Item -ItemType Directory -Force -Path $env:TEMP | Out-Null

$logOut = Join-Path $root 'data\server-out.log'
$logErr = Join-Path $root 'data\server-err.log'

Start-Process -FilePath $node `
  -ArgumentList 'node_modules\tsx\dist\cli.mjs', 'server/index.ts' `
  -WorkingDirectory $root `
  -WindowStyle Hidden `
  -RedirectStandardOutput $logOut `
  -RedirectStandardError $logErr

Write-Output "SIGAP dimulai pada port $Port. Log: $logOut"
