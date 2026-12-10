@echo off
setlocal
cd /d "%~dp0"
set "EXPO_PUBLIC_FIREBASE_MODE=emulator"
set "EXPO_PUBLIC_FIREBASE_PROJECT_ID=fieldtrack-mostafa"
set "npm_config_cache=%~dp0.npm-cache"
if /i "%~1"=="android-studio" set "FIELDTRACK_EMULATOR_HOST=10.0.2.2"
if not defined FIELDTRACK_EMULATOR_HOST for /f "delims=" %%I in ('node -e "const wifi = require('os').networkInterfaces()['Wi-Fi']; const ip = wifi?.find(function(a) { return a.family === 'IPv4' ? !a.address.startsWith('169.254.') : false; }); if (ip) console.log(ip.address)"') do set "FIELDTRACK_EMULATOR_HOST=%%I"
if not defined FIELDTRACK_EMULATOR_HOST (
  echo No Windows Wi-Fi IPv4 address found. Run ipconfig and set FIELDTRACK_EMULATOR_HOST to your Wi-Fi IPv4 address.
  exit /b 1
)
set "EXPO_PUBLIC_FIREBASE_EMULATOR_HOST=%FIELDTRACK_EMULATOR_HOST%"
echo Firebase mode: emulator ^| Project: fieldtrack-mostafa ^| Host: %EXPO_PUBLIC_FIREBASE_EMULATOR_HOST%
echo Firebase TCP ports: Auth 9099, Firestore 8080, Functions 5001, Storage 9199.
if /i "%~1"=="android-studio" (
  call npx expo start --go --localhost --android --clear
  exit /b
)
echo Starting Expo Go with a Metro tunnel and cleared cache. Keep the phone on the same Wi-Fi for Firebase.
call npx expo start --go --tunnel --clear
exit /b %errorlevel%
