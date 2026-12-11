@echo off
setlocal
cd /d "%~dp0"
where.exe node >nul 2>&1 || (echo Install Node.js 22 LTS and reopen the terminal. & exit /b 1)
node scripts\fieldtrack-dev.cjs start %*
exit /b %errorlevel%
