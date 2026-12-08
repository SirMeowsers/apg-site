@echo off
setlocal
if not exist "%~dp0install.ps1" (
  echo Extract all files from APG_ThugMachine_Setup.zip, then open Setup APG Front Desk again.
  pause
  exit /b 1
)
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1" %*
if errorlevel 1 (
  echo Setup needs attention. See the message above. You can run Setup again to repair APG Front Desk.
  pause
  exit /b 1
)
exit /b 0
