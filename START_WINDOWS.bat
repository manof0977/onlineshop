@echo off
title Import Intelligence - One Click Start
cd /d "%~dp0"
echo ============================================================
echo   Import Intelligence (China to Nepal) - starting...
echo   Keep this window open while using the app.
echo ============================================================
echo.

where python >nul 2>nul
if errorlevel 1 (
  echo [SETUP NEEDED] Python is not installed yet.
  echo  1. Open https://www.python.org/downloads/ and install Python.
  echo  2. IMPORTANT: tick "Add python.exe to PATH" in the installer.
  echo  3. Then double-click this file again.
  pause
  exit /b 1
)
where node >nul 2>nul
if errorlevel 1 (
  echo [SETUP NEEDED] Node.js is not installed yet.
  echo  1. Open https://nodejs.org/ and install the LTS version.
  echo  2. Then double-click this file again.
  pause
  exit /b 1
)

if not exist .venv (
  echo First run: preparing Python environment...
  python -m venv .venv
)
if not exist .venv\.installed (
  echo First run: downloading backend libraries (needs internet, one time)...
  .venv\Scripts\python.exe -m pip install -r backend\requirements.txt
  if errorlevel 1 ( echo Install failed - check your internet and run again. & pause & exit /b 1 )
  echo ok > .venv\.installed
)
if not exist frontend\node_modules (
  echo First run: downloading dashboard libraries (one time)...
  pushd frontend
  call npm install --no-audit --no-fund
  popd
)
if not exist frontend\.next (
  echo First run: preparing the dashboard (one time, may take a minute)...
  pushd frontend
  call npm run build
  popd
)

echo Starting the engine (background window)...
pushd backend
start "ImportIntelligence API" /min ..\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000
popd
timeout /t 4 >nul

echo Opening your browser at http://localhost:3000 ...
start "" http://localhost:3000
echo.
echo Login:  admin@example.com  /  ChangeMe123!
echo (Change the password after login: click your name, top right.)
echo.
echo To STOP the app: run STOP_WINDOWS.bat or close both windows.
echo.
pushd frontend
call npm start
popd
