@echo off
title Disable PersonalTrack Startup
set "SHORTCUT=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\PersonalTrackLifeOS.lnk"
if exist "%SHORTCUT%" (
  del "%SHORTCUT%"
  echo [OK] Removed PersonalTrack from Windows Startup.
) else (
  echo PersonalTrack was not registered in Windows Startup.
)
pause
