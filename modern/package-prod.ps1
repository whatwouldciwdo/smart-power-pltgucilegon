# SmartPower v2 - Lean Production Packager for Windows Server
# Menghasilkan folder d:\SmartPower\SmartPower\deploy-smartpower
# beserta arsip siap salin d:\SmartPower\SmartPower\deploy-smartpower.zip

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$modernDir = $PSScriptRoot
$outDir = Join-Path $root 'deploy-smartpower'
$zipPath = Join-Path $root 'deploy-smartpower.zip'

Write-Host "[1/5] Build frontend & backend terbaru..." -ForegroundColor Cyan
Push-Location (Join-Path $modernDir 'frontend')
cmd /c "npm run build"
if ($LASTEXITCODE -ne 0) { throw "Frontend build gagal" }
Pop-Location

Push-Location (Join-Path $modernDir 'backend')
cmd /c "npm run build"
if ($LASTEXITCODE -ne 0) { throw "Backend build gagal" }
Pop-Location

Write-Host "[2/5] Menyiapkan folder deploy bersih di $outDir ..." -ForegroundColor Cyan
if (Test-Path $outDir) { Remove-Item $outDir -Recurse -Force }
if (Test-Path $zipPath) { Remove-Item $zipPath -Force }
New-Item -ItemType Directory -Path (Join-Path $outDir 'backend\uploads') -Force | Out-Null
New-Item -ItemType Directory -Path (Join-Path $outDir 'backend\logs') -Force | Out-Null
New-Item -ItemType Directory -Path (Join-Path $outDir 'frontend') -Force | Out-Null

Copy-Item (Join-Path $modernDir 'backend\dist') (Join-Path $outDir 'backend\dist') -Recurse
Copy-Item (Join-Path $modernDir 'backend\package.json') (Join-Path $outDir 'backend\package.json')
Copy-Item (Join-Path $modernDir 'backend\package-lock.json') (Join-Path $outDir 'backend\package-lock.json')
Copy-Item (Join-Path $modernDir 'backend\.env') (Join-Path $outDir 'backend\.env')
Copy-Item (Join-Path $modernDir 'frontend\dist') (Join-Path $outDir 'frontend\dist') -Recurse
Copy-Item (Join-Path $modernDir 'DEPLOY-WINDOWS-SERVER.md') (Join-Path $outDir 'DEPLOY-WINDOWS-SERVER.md')

@'
@echo off
cd /d "%~dp0backend"
node dist\server.js
pause
'@ | Set-Content -Path (Join-Path $outDir 'start-smartpower.bat') -Encoding ASCII

Write-Host "[3/5] Memasang dependencies produksi saja (--omit=dev)..." -ForegroundColor Cyan
Push-Location (Join-Path $outDir 'backend')
cmd /c "npm ci --omit=dev"
if ($LASTEXITCODE -ne 0) { throw "npm ci --omit=dev gagal" }
Pop-Location

Write-Host "[4/5] Membuat arsip ZIP ($zipPath)..." -ForegroundColor Cyan
Compress-Archive -Path (Join-Path $outDir '*') -DestinationPath $zipPath -CompressionLevel Optimal

Write-Host "[5/5] Ringkasan ukuran paket..." -ForegroundColor Cyan
$folderBytes = (Get-ChildItem $outDir -Recurse -File | Measure-Object Length -Sum).Sum
$zipBytes = (Get-Item $zipPath).Length
Write-Host ("Folder deploy-smartpower : {0} MB" -f [math]::Round($folderBytes / 1MB, 2)) -ForegroundColor Green
Write-Host ("Arsip  deploy-smartpower.zip : {0} MB" -f [math]::Round($zipBytes / 1MB, 2)) -ForegroundColor Green
