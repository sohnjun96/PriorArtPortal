@echo off
setlocal
chcp 65001 >nul
pushd "%~dp0" || exit /b 1
set "runner=py -3"
py -3 -c "import sys; sys.exit(sys.version_info < (3, 10))" >nul 2>&1
if not errorlevel 1 goto start
set "runner=python"
python -c "import sys; sys.exit(sys.version_info < (3, 10))" >nul 2>&1
if not errorlevel 1 goto start
echo Python 3.10 이상을 설치한 뒤 start.cmd를 다시 실행하세요.
pause
popd
exit /b 1

:start
%runner% -X utf8 -B pc_sync.py --pc
set "result=%errorlevel%"
if not "%result%"=="0" pause
popd
exit /b %result%
