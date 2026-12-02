# Deploy SIGAP di Windows Server

Panduan ini dipakai untuk VPS Windows (diuji pada Windows Server 2022, RAM 8 GB).
Tidak memakai Docker karena Docker Desktop tidak didukung di Windows Server.

## 1. Prasyarat

| Komponen | Versi | Catatan |
|---|---|---|
| Windows Server | 2022 | 2012 dan 2016 tidak didukung Node 22 |
| Node.js | 22 LTS | MSI resmi, install all users |
| pnpm | 11.x | `npm install -g pnpm@11` |
| Python | 3.11 | hanya untuk OCR (PaddleOCR) |
| Visual C++ Redistributable | 2015-2022 | dibutuhkan onnxruntime |

## 2. Ambil kode

```powershell
cd C:\
# dari arsip
Expand-Archive C:\Windows\Temp\sigap-app.zip -DestinationPath C:\sigap -Force
# atau dari git
git clone https://github.com/dingsyndrome/Whatsapp-Lantas-Bot.git C:\sigap
```

## 3. Konfigurasi `.env`

```ini
DATABASE_URL="file:../data/app.db"
PORT=3000
NODE_ENV="production"
APP_BASE_URL="http://<ip-vps>:3000"
STORAGE_DIR="./storage"
LOG_LEVEL="info"
CORS_ORIGIN="*"
TZ="Asia/Jakarta"
WA_DRIVER="baileys"
WA_SESSION_PATH="./data/wa-session"
WA_WEB_VERSION="2.3000.1051993126"
APP_USER="admin"
APP_PASS="<sandi-kuat>"
```

`WA_WEB_VERSION` wajib diisi. Versi bawaan Baileys ditolak server WhatsApp
dengan kode 405 sehingga QR tidak pernah muncul.

## 4. Pasang dependensi dan siapkan database

```powershell
cd C:\sigap
pnpm install --frozen-lockfile
pnpm exec prisma migrate deploy
node node_modules\tsx\dist\cli.mjs scripts\seed-production.ts C:\sigap\data\DATA_PERSONIL.xlsx
pnpm build
```

## 5. OCR (PaddleOCR)

```powershell
# Python 3.11 + VC++ Redistributable dipasang lebih dulu
powershell -File scripts\windows\install-ocr.ps1
```

Skrip membuat `.venv-ocr` di folder proyek. Tanpa venv ini OCR jatuh ke
Tesseract dan keyakinan turun ke 20-40%.

## 6. Jalankan sebagai service

```powershell
# buat task auto-start saat boot
$action  = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument '-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File C:\sigap\start-sigap.ps1' -WorkingDirectory 'C:\sigap'
$trigger = New-ScheduledTaskTrigger -AtStartup
$setting = New-ScheduledTaskSettingsSet -StartWhenAvailable -ExecutionTimeLimit ([TimeSpan]::Zero)
Register-ScheduledTask -TaskName 'SIGAP Server' -Action $action -Trigger $trigger -Settings $setting -User 'SYSTEM' -RunLevel Highest -Force
Start-ScheduledTask -TaskName 'SIGAP Server'
```

Startup butuh 20-35 detik karena pemindaian antivirus pada `node_modules`.

## 7. Firewall dan akses

```powershell
New-NetFirewallRule -DisplayName 'SIGAP Server 3000' -Direction Inbound -Protocol TCP -LocalPort 3000 -Action Allow
```

Dashboard: `http://<ip-vps>:3000`, login memakai `APP_USER` dan `APP_PASS`.

## 8. Backup harian

```powershell
$action  = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument '-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File C:\sigap\scripts\windows\backup-vps.ps1' -WorkingDirectory 'C:\sigap'
$trigger = New-ScheduledTaskTrigger -Daily -At '02:00'
Register-ScheduledTask -TaskName 'SIGAP Backup' -Action $action -Trigger $trigger -User 'SYSTEM' -RunLevel Highest -Force
```

Isi backup: `app.db`, `storage/`, `data/wa-session/`, disimpan 7 hari di
`data\backup\sigap-<tanggal>`.

## 9. Keamanan

- Batasi RDP dan SSH hanya dari IP admin
- Tutup WinRM 5985 setelah pemasangan
- Jangan biarkan security group `ALL / 0.0.0.0/0`
- Pertimbangkan HTTPS lewat domain + reverse proxy
