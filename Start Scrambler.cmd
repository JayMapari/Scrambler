@echo off
setlocal
cd /d "%~dp0"
docker info >nul 2>&1
if errorlevel 1 (
    echo Starting Docker Desktop...
    docker desktop start --timeout 120
    if errorlevel 1 goto failed
)
docker compose up -d --wait --wait-timeout 90
if errorlevel 1 goto failed
for /f "tokens=2 delims=:" %%P in ('docker compose port scrambler 8000') do (
    echo Scrambler is running at http://localhost:%%P/
    if /i not "%~1"=="--no-browser" start "" "http://localhost:%%P/"
    exit /b 0
)
:failed
echo Could not open Scrambler. Check Docker Desktop and the messages above.
pause
exit /b 1
