@echo off
cd /d "%~dp0"
set "VANRAKSHA_HOST="
for /f "tokens=2 delims=:" %%a in ('ipconfig ^| findstr /C:"IPv4 Address"') do for /f "tokens=1" %%b in ("%%a") do if not defined VANRAKSHA_HOST set "VANRAKSHA_HOST=%%b"
echo Keep this window open while using VanRaksha.
"..\work\venv\Scripts\python.exe" server.py
pause
