@echo off
setlocal
cd /d "%~dp0"
node scripts\fieldtrack-dev.cjs firebase %*
exit /b %errorlevel%
