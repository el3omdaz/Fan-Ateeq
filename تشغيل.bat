@echo off
title Alfan Alateeq Studio
cd /d "%~dp0"
if not exist node_modules (
  echo Installing packages for the first time...
  call npm install
)
echo Building the interface...
call npx vite build --logLevel warn
if errorlevel 1 (
  echo Build failed. See the message above.
  pause
  exit /b 1
)
start "" http://localhost:3333
node server/index.js
pause
