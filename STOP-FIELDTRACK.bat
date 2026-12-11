@echo off
setlocal
cd /d "%~dp0"
where.exe node >nul 2>&1 || (echo Node.js is required to verify the Firebase backup before shutdown. & exit /b 1)
node scripts\fieldtrack-dev.cjs stop %*
exit /b %errorlevel%
