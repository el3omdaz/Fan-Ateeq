@echo off
title Alfan Alateeq Studio - SANDBOX (mock providers, nothing is charged)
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
echo.
echo SANDBOX MODE: mock providers and separate test data.
echo No real service is contacted and no credits are spent.
start "" http://localhost:3344
node test/sandbox.js
pause
