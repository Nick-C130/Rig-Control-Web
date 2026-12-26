@echo off
setlocal
cd /d "%~dp0..\.."

rem Settings, accounts and logs live outside this folder, so updates never touch them.
set "RCW_DATA_DIR=%APPDATA%\RigControl Web"
if not exist "%RCW_DATA_DIR%" mkdir "%RCW_DATA_DIR%"

for /f %%i in ('git rev-parse HEAD:package-lock.json') do set "DEPS=%%i"
for /f %%i in ('git rev-parse HEAD') do set "CODE=%%i"
set "OLD_DEPS="
set "OLD_CODE="
if exist .deps-stamp set /p OLD_DEPS=<.deps-stamp
if exist .build-stamp set /p OLD_CODE=<.build-stamp

if not exist node_modules set "OLD_DEPS="
if not "%DEPS%"=="%OLD_DEPS%" (
  echo Installing components. The first time takes several minutes...
  del .deps-stamp .build-stamp 2>nul
  set "OLD_CODE="
  call npm ci --no-audit --no-fund || goto :failed
  >.deps-stamp echo %DEPS%
)

if not exist dist\index.html set "OLD_CODE="
if not "%CODE%"=="%OLD_CODE%" (
  echo Building the new version...
  call npm run build || goto :failed
  call npm run build:electron || goto :failed
  >.build-stamp echo %CODE%
)

echo Starting RigControl Web. Keep this window open while you use it.
call npx electron .
exit /b 0

:failed
echo.
echo Something went wrong above. Please send a photo of this window.
pause
exit /b 1
