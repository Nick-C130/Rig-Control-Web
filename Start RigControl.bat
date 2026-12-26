@echo off
rem Double-click to fetch the newest version and start RigControl Web.
rem Everything sits in one bracketed block because the update may replace this file while it runs.
(
  cd /d "%~dp0"
  git fetch --quiet origin claude/project-thread-qnvimo && git checkout --quiet claude/project-thread-qnvimo 2>nul || git checkout --quiet -b claude/project-thread-qnvimo origin/claude/project-thread-qnvimo 2>nul
  git merge --quiet --ff-only origin/claude/project-thread-qnvimo || echo Could not update. Starting the version already here.
  call scripts\windows\build-and-run.bat
  exit /b
)
