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

:: Check runtime dependencies. The server loads adm-zip, pdfjs-dist, @napi-rs/canvas and ws at startup,
:: so installing only ws is not enough. Prefer the lockfile (npm ci); fall back to npm install when it is absent.
if not exist "node_modules\ws" goto :install_deps
if not exist "node_modules\adm-zip" goto :install_deps
if not exist "node_modules\pdfjs-dist" goto :install_deps
goto :deps_ready

:install_deps
echo   Installing runtime dependencies (this may take a few minutes)...
if exist "package-lock.json" (
    call npm ci --omit=dev --no-audit --no-fund
) else (
    call npm install --omit=dev --no-audit --no-fund
)
if %errorlevel% neq 0 (
    echo   [ERROR] Failed to install dependencies.
    echo   Please run "npm ci --omit=dev" in this directory and check the error above.
    pause
    exit /b 1
)

:deps_ready

:: Stop an old ATT server instance only. Match the command line of the listening process,
:: so other unrelated Node services are never terminated.
echo   Checking for old server instance...
powershell -NoProfile -ExecutionPolicy Bypass -Command "foreach ($port in 9876,9877) { $c = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1; if ($c) { $p = Get-CimInstance Win32_Process -Filter ('ProcessId=' + $c.OwningProcess) -ErrorAction SilentlyContinue; if ($p -and $p.Name -eq 'node.exe' -and $p.CommandLine -match 'server\.js') { Write-Host ('   Old ATT server PID ' + $p.ProcessId + ' stopped.'); Stop-Process -Id $p.ProcessId -Force } } }; Start-Sleep -Milliseconds 400"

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
