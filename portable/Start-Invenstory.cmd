@echo off
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Start-Invenstory.ps1"
if errorlevel 1 pause
