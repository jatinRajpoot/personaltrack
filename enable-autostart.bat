@echo off
title Enable PersonalTrack Autopilot on Startup
cd /d "%~dp0"
echo Installing PersonalTrack Life OS silent background startup...
powershell -NoProfile -Command "$s=(New-Object -COM WScript.Shell).CreateShortcut('%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\PersonalTrackLifeOS.lnk'); $s.TargetPath='wscript.exe'; $s.Arguments='\"%~dp0launch-silent.vbs\"'; $s.WorkingDirectory='%~dp0'; $s.Description='PersonalTrack Life OS Autopilot'; $s.Save()"
if %errorlevel% equ 0 (
  echo [OK] Startup shortcut installed! PersonalTrack will now start silently every time Windows boots.
  wscript.exe "%~dp0launch-silent.vbs"
  timeout /t 2 /nobreak >nul
  start "" "http://127.0.0.1:4321"
) else (
  echo [ERROR] Could not create Startup shortcut.
)
pause
