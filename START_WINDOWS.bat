@echo off
setlocal
title Import Intelligence - One Click Start
cd /d "%~dp0"

echo ============================================================
echo   Import Intelligence - China to Nepal
echo   Keep this window open while using the app.
echo   Progress log: start_log.txt in this folder.
echo ============================================================
echo.
echo ==== Import Intelligence start log ==== > start_log.txt

rem ---------- find Python ----------
set "PYCMD="
py -3 --version >nul 2>nul
if not errorlevel 1 set "PYCMD=py -3"
if defined PYCMD goto python_ok
python --version >nul 2>nul
if not errorlevel 1 set "PYCMD=python"
if defined PYCMD goto python_ok
echo [SETUP NEEDED] Python was not found on this computer.
echo.
echo  1. Open https://www.python.org/downloads/ in your browser.
echo  2. Download and install Python.
echo  3. IMPORTANT: on the FIRST installer screen, tick the box
echo     "Add python.exe to PATH" at the bottom.
echo  4. After it installs, double-click this file again.
echo.
pause
exit /b 1
:python_ok
echo Python found: %PYCMD%
echo Python found: %PYCMD% >> start_log.txt

rem ---------- find Node.js ----------
where npm >nul 2>nul
if not errorlevel 1 goto node_ok
echo [SETUP NEEDED] Node.js was not found on this computer.
echo.
echo  1. Open https://nodejs.org/ in your browser.
echo  2. Download and install the LTS version - next, next, finish.
echo  3. After it installs, double-click this file again.
echo.
pause
exit /b 1
:node_ok
echo Node.js found.
echo Node.js found >> start_log.txt

rem ---------- Python environment ----------
if exist ".venv\Scripts\python.exe" goto venv_ok
echo First run: preparing the Python environment...
%PYCMD% -m venv .venv >> start_log.txt 2>&1
if exist ".venv\Scripts\python.exe" goto venv_ok
echo.
echo [ERROR] Could not create the Python environment.
echo Send the file start_log.txt for help.
pause
exit /b 1
:venv_ok

rem ---------- backend libraries ----------
if exist ".venv\.installed" goto deps_ok
echo First run: downloading backend libraries.
echo This needs internet and can take a few minutes. Please wait...
echo --- pip install >> start_log.txt
".venv\Scripts\python.exe" -m pip install -r backend\requirements.txt >> start_log.txt 2>&1
if not errorlevel 1 goto deps_mark
echo.
echo [ERROR] Backend library download failed.
echo Check your internet connection, then double-click this file again.
echo Details are saved in start_log.txt.
pause
exit /b 1
:deps_mark
echo ok > ".venv\.installed"
:deps_ok

rem ---------- dashboard libraries ----------
if exist "frontend\node_modules" goto npm_ok
echo First run: downloading dashboard libraries. Please wait...
echo --- npm install >> start_log.txt
pushd frontend
call npm install --no-audit --no-fund >> ..\start_log.txt 2>&1
set "RC=%errorlevel%"
popd
if "%RC%"=="0" goto npm_ok
echo.
echo [ERROR] Dashboard library download failed.
echo Check your internet connection, then double-click this file again.
echo Details are saved in start_log.txt.
pause
exit /b 1
:npm_ok

rem ---------- prepare dashboard ----------
if exist "frontend\.next" goto build_ok
echo First run: preparing the dashboard. This can take a minute...
echo --- npm build >> start_log.txt
pushd frontend
call npm run build >> ..\start_log.txt 2>&1
set "RC=%errorlevel%"
popd
if "%RC%"=="0" goto build_ok
echo.
echo [ERROR] Dashboard preparation failed.
echo Details are saved in start_log.txt - send that file for help.
pause
exit /b 1
:build_ok

rem ---------- start the engine ----------
echo Starting the engine in a small background window...
echo --- starting api >> start_log.txt
pushd backend
start "Import Intelligence Engine" /min cmd /c "..\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000 >> ..\api_log.txt 2>&1 & echo. & echo Engine stopped. Details in api_log.txt. & pause"
popd

rem ---------- wait for the engine ----------
set "TRIES=0"
:waitapi
timeout /t 2 >nul
curl -s -o nul http://127.0.0.1:8000/api/health >nul 2>nul
if not errorlevel 1 goto api_ok
set /a TRIES+=1
if %TRIES% LSS 15 goto waitapi
echo.
echo [WARNING] The engine is slower than expected to start.
echo The browser will still open - refresh the page in a few seconds.
echo If it keeps failing, send api_log.txt for help.
:api_ok

echo Opening your browser at http://localhost:3000 ...
start "" http://localhost:3000
echo.
echo  Login:    admin@example.com
echo  Password: ChangeMe123!
echo  Change the password after login - click your name, top right.
echo.
echo  To STOP the app: double-click STOP_WINDOWS.bat
echo  or close this window and the small engine window.
echo.
pushd frontend
call npm start
popd
echo.
echo The dashboard has stopped. If this was unexpected,
echo send start_log.txt and api_log.txt for help.
pause
