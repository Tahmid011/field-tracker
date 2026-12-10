@echo off
setlocal
cd /d "%~dp0"
set "EXPO_PUBLIC_FIREBASE_MODE=usb"
set "EXPO_PUBLIC_FIREBASE_PROJECT_ID=fieldtrack-mostafa"
set "npm_config_cache=%~dp0.npm-cache"
echo Firebase USB mode ^| Project: fieldtrack-mostafa ^| Host: 127.0.0.1
echo ADB reverse ports: Auth 9099, Firestore 8080, Functions 5001, Storage 9199.
echo Starting Expo Go with a Metro tunnel and cleared cache.
call npx expo start --go --tunnel --clear
exit /b %errorlevel%
