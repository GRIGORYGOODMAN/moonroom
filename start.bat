@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>nul || (
  echo Install Node.js 22 or newer from https://nodejs.org/
  pause
  exit /b 1
)
if not exist node_modules\ws\index.js goto install
if not exist node_modules\@cherrystudio\ffmpeg-win32-x64\ffmpeg.exe goto install
goto launch
:install
  call npm ci --omit=dev --ignore-scripts
  if errorlevel 1 goto failed
:launch
node server.mjs --open
if not errorlevel 1 exit /b
:failed
pause
