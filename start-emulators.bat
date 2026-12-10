@echo off
setlocal
cd /d "%~dp0"
set "GCLOUD_PROJECT=fieldtrack-mostafa"
set "npm_config_cache=%~dp0.npm-cache"
if not defined FUNCTIONS_DISCOVERY_TIMEOUT set "FUNCTIONS_DISCOVERY_TIMEOUT=90"
echo Starting Auth, Firestore, Functions and Storage emulators for fieldtrack-mostafa...
echo LAN TCP ports: Auth 9099, Firestore 8080, Functions 5001, Storage 9199.
echo Use a trusted Private Wi-Fi network and scoped Windows Firewall rules.
set "import_dir=.firebase\emulator-data"
if not "%~1"=="" set "import_dir=%~1"
if exist "%import_dir%\firebase-export-metadata.json" goto restore
if not "%~1"=="" (
  echo Firebase export metadata not found at "%import_dir%".
  exit /b 1
)
call npx firebase emulators:start --project fieldtrack-mostafa --only auth,firestore,functions,storage --export-on-exit .firebase/emulator-data
exit /b %errorlevel%
:restore
call npx firebase emulators:start --project fieldtrack-mostafa --only auth,firestore,functions,storage --import "%import_dir%" --export-on-exit .firebase/emulator-data
exit /b %errorlevel%
