@echo off
setlocal
cd /d "%~dp0"
set "GCLOUD_PROJECT=fieldtrack-mostafa"
set "FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099"
set "FIRESTORE_EMULATOR_HOST=127.0.0.1:8080"
set "npm_config_cache=%~dp0.npm-cache"
echo Seeding the local emulator only. Keep start-emulators.bat running in another window.
node functions\seed-emulator.js
endlocal
