@echo off
setlocal
set "ADB=%LOCALAPPDATA%\Android\Sdk\platform-tools\adb.exe"
set "APK=%~dp0android\app\build\outputs\apk\release\app-release.apk"

if not exist "%ADB%" (
  echo ADB not found at %ADB%
  pause
  exit /b 1
)
if not exist "%APK%" (
  echo APK not found at %APK%
  pause
  exit /b 1
)

echo Checking connected Android devices...
"%ADB%" devices -l
echo.
echo Installing PersonalTrack on connected device...
"%ADB%" install -r "%APK%"
if errorlevel 1 (
  echo.
  echo Install failed. Make sure USB Debugging is enabled and accept the prompt on your Mi A3.
  pause
  exit /b 1
)
echo.
echo Launching PersonalTrack...
"%ADB%" shell monkey -p com.personaltrack.app -c android.intent.category.LAUNCHER 1 >nul 2>&1
echo Done!
pause
