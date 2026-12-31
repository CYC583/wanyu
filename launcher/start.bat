@echo off
cd /d "%~dp0"
if not exist "launcher\headers.txt" (
  echo Please unzip the whole folder first, then open this file again.
  pause
  exit /b 1
)
if exist "launcher\wanyu.exe" "launcher\wanyu.exe"
powershell -NoProfile -ExecutionPolicy Bypass -File "launcher\serve.ps1"
pause
