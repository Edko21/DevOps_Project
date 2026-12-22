@echo off
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Stop-Invenstory.ps1"
if errorlevel 1 pause
