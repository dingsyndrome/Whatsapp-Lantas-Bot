$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

function Step($t) { Write-Output ("== " + $t) }

Step 'unduh installer Python 3.11'
$exe = Join-Path $env:TEMP 'python-3.11.9-amd64.exe'
if (-not (Test-Path $exe)) {
  Invoke-WebRequest 'https://www.python.org/ftp/python/3.11.9/python-3.11.9-amd64.exe' -OutFile $exe -UseBasicParsing
}
Write-Output ("installer: " + [math]::Round((Get-Item $exe).Length/1MB,1) + " MB")

Step 'pasang Python (silent, all users)'
$proc = Start-Process $exe -ArgumentList '/quiet','InstallAllUsers=1','PrependPath=1','Include_pip=1','Include_launcher=1' -Wait -PassThru
Write-Output ("exit installer: " + $proc.ExitCode)

$python = 'C:\Program Files\Python311\python.exe'
if (-not (Test-Path $python)) { throw 'Python tidak terpasang di C:\Program Files\Python311' }
Write-Output (& $python --version)

Step 'buat virtual environment OCR'
if (-not (Test-Path 'C:\sigap\.venv-ocr\Scripts\python.exe')) {
  & $python -m venv C:\sigap\.venv-ocr
}
$vpy = 'C:\sigap\.venv-ocr\Scripts\python.exe'
Write-Output (& $vpy --version)

Step 'pasang paket OCR'
& $vpy -m pip install --upgrade pip --quiet
& $vpy -m pip install --only-binary=:all: numpy==1.26.4 onnxruntime==1.20.1 opencv-python-headless rapidocr 2>&1 | Select-Object -Last 12
Write-Output ("exit pip: " + $LASTEXITCODE)

Step 'uji modul'
& $vpy -c "import rapidocr, onnxruntime, cv2, numpy; print('rapidocr', rapidocr.__version__ if hasattr(rapidocr,'__version__') else 'ok'); print('onnxruntime', onnxruntime.__version__); print('cv2', cv2.__version__); print('numpy', numpy.__version__)"
