$ErrorActionPreference = 'Stop'
$root = 'C:\sigap'
Set-Location $root
$port = 3000

$listening = Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue
if ($listening) {
  Write-Output ("SIGAP sudah berjalan di port " + $port + " (PID " + $listening[0].OwningProcess + ")")
  exit 0
}

$node = 'C:\Program Files\nodejs\node.exe'
if (-not (Test-Path $node)) { $node = (Get-Command node).Source }

$env:NODE_ENV = 'production'
$env:PORT = "$port"

Start-Process -FilePath $node `
  -ArgumentList 'node_modules\tsx\dist\cli.mjs', 'server/index.ts' `
  -WorkingDirectory $root `
  -WindowStyle Hidden `
  -RedirectStandardOutput (Join-Path $root 'data\server-out.log') `
  -RedirectStandardError (Join-Path $root 'data\server-err.log')

Write-Output ("SIGAP dimulai di port " + $port)
