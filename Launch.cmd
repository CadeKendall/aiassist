@echo off
rem Starts the overlay. It runs in the background: look for the dot in the system tray.
cd /d "%~dp0"
if not exist "dist-electron\overlay-main.cjs" (
  echo First run: install dependencies and run npm run build:overlay. See README.md.
  pause
  exit /b 1
)
set ELECTRON_RUN_AS_NODE=
start "AI Assist" "node_modules\electron\dist\electron.exe" "dist-electron\overlay-main.cjs"
