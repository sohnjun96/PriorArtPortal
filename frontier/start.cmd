@echo off
setlocal
chcp 65001 >nul
set "engine=%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe"
if not exist "%engine%" (
  echo Windows PowerShell 5.1 is required.
  pause
  exit /b 1
)
"%engine%" -NoLogo -NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -File "%~dp0pc_sync.ps1" %*
set "result=%errorlevel%"
if not "%result%"=="0" if "%~1"=="" pause
exit /b %result%
