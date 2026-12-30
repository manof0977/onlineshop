@echo off
setlocal EnableExtensions
title EMA20 Reclaim Terminal - BTCUSDT 15m
cd /d "%~dp0"

echo ==============================================
echo   EMA20 Reclaim - BTCUSDT 15m Research Terminal
echo ==============================================
echo.

REM -- Option 1: local web server (best mode: saved sessions via browser storage) --
where py >nul 2>&1
if %errorlevel%==0 (
  echo Using Python via py launcher on http://127.0.0.1:8080 ...
  start "" http://127.0.0.1:8080
  py -m http.server 8080 --bind 127.0.0.1
  goto :end
)
where python >nul 2>&1
if %errorlevel%==0 (
  echo Using Python on http://127.0.0.1:8080 ...
  start "" http://127.0.0.1:8080
  python -m http.server 8080 --bind 127.0.0.1
  goto :end
)
where npx >nul 2>&1
if %errorlevel%==0 (
  echo Using Node/npx on http://127.0.0.1:8080 ...
  start "" http://127.0.0.1:8080
  npx --yes serve -l 8080 .
  goto :end
)
where php >nul 2>&1
if %errorlevel%==0 (
  echo Using PHP on http://127.0.0.1:8080 ...
  start "" http://127.0.0.1:8080
  php -S 127.0.0.1:8080
  goto :end
)

REM -- Option 2: no server tools installed - open the standalone single-file build --
if exist "dist\EMA20-Reclaim-Terminal.html" (
  echo No Python/Node/PHP found - opening the standalone single-file app instead.
  echo Everything works, including live Binance data. Just close the tab to exit.
  echo.
  start "" "%~dp0dist\EMA20-Reclaim-Terminal.html"
  goto :end
)

echo ==============================================
echo   ERROR: Could not start the app.
echo   Please install Python 3 from https://python.org
echo   tick "Add python.exe to PATH" during setup,
echo   and run start.bat again.
echo ==============================================
pause

:end
endlocal
