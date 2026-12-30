@echo off
setlocal
cd /d "%~dp0"
docker compose stop
if errorlevel 1 (
    echo Could not stop Scrambler. Check Docker Desktop and the messages above.
    pause
    exit /b 1
)
