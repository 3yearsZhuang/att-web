@echo off
title Algorithm Training Tool

:: Switch to this bat file's directory
cd /d "%~dp0"

echo.
echo   ========================================
echo     Algorithm Training Tool - Starting...
echo   ========================================
echo.

:: Check Node.js
where node >nul 2>&1
if %errorlevel% neq 0 (
    echo   [ERROR] Node.js not found. Please install Node.js first.
    echo   Download: https://nodejs.org/
    pause
    exit /b 1
)

:: Check ws module
if not exist "node_modules\ws" (
    echo   Installing dependencies...
    call npm install ws --no-audit --no-fund
    if %errorlevel% neq 0 (
        echo   [ERROR] Failed to install dependencies.
        pause
        exit /b 1
    )
)

:: Stop any old server instance, so double-click always loads the latest code
echo   Checking for old server instance...
powershell -NoProfile -ExecutionPolicy Bypass -Command "foreach ($port in 9876,9877) { $c = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1; if ($c) { $p = Get-Process -Id $c.OwningProcess -ErrorAction SilentlyContinue; if ($p -and $p.ProcessName -eq 'node') { Write-Host ('   Old server PID ' + $p.Id + ' stopped.'); Stop-Process -Id $p.Id -Force } } }; Start-Sleep -Milliseconds 400"

:: Start server (WebSocket:9876 + HTTP:9877)
echo   Starting server (WebSocket:9876 + Web:9877)...
start "ATT-Server" cmd /k node server.js

:: Wait for server to start
powershell -NoProfile -Command "Start-Sleep -Seconds 3"

:: Verify BOTH ports are listening (locale-safe check)
powershell -NoProfile -ExecutionPolicy Bypass -Command "if (-not (Get-NetTCPConnection -LocalPort 9876 -State Listen -ErrorAction SilentlyContinue)) { exit 1 }; if (-not (Get-NetTCPConnection -LocalPort 9877 -State Listen -ErrorAction SilentlyContinue)) { exit 1 } else { exit 0 }"
if %errorlevel% neq 0 (
    echo   [ERROR] Server failed to start. Check the ATT-Server window for errors.
    pause
    exit /b 1
)

:: Open browser
echo   Opening browser...
start "" "http://localhost:9877"

echo.
echo   Server is running in the "ATT-Server" window.
echo   Close that window to stop the server.
echo   Happy coding!
echo.
