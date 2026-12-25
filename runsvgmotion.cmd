@echo off
setlocal
rem Dev launcher for Rona SVG Motion.
rem Installs dependencies on first run, then starts Vite and opens the browser.
cd /d "%~dp0"

where npm >nul 2>nul
if errorlevel 1 (
    echo.
    echo Node.js/npm tidak ditemukan. Install Node.js 20+ dulu dari https://nodejs.org
    echo.
    pause
    exit /b 1
)

if not exist "node_modules\" (
    echo.
    echo Menginstall dependensi ^(npm install^)...
    echo.
    call npm install --no-audit --no-fund
    if errorlevel 1 (
        echo.
        echo Gagal menginstall dependensi.
        echo.
        pause
        exit /b 1
    )
)

echo.
echo Menjalankan Rona SVG Motion di http://127.0.0.1:5173
echo Tekan Ctrl+C untuk berhenti.
echo.
call npm run dev -- --open %*
exit /b %errorlevel%
