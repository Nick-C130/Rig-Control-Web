@echo off
rem Double-click to fetch the newest version and start RigControl Web.
rem Everything sits in one bracketed block because the update may replace this file while it runs.
(
  cd /d "%~dp0"
  git fetch --quiet origin main && git checkout --quiet main 2>nul || git checkout --quiet -b main origin/main 2>nul
  git merge --quiet --ff-only origin/main || echo Could not update. Starting the version already here.
  call scripts\windows\build-and-run.bat
  exit /b
)
