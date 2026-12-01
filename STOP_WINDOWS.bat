@echo off
title Stopping Import Intelligence...
powershell -Command "Get-NetTCPConnection -LocalPort 3000,8000 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }"
echo Import Intelligence stopped.
timeout /t 2 >nul
