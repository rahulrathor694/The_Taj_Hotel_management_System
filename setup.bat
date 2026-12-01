@echo off
cd /d "%~dp0"
echo === THE TAJ (Node.js + MySQL) setup ===
if not exist .env copy .env.example .env
call npm.cmd install || goto :fail
call npm.cmd run db:init || goto :fail
call npm.cmd run db:seed || goto :fail
echo.
echo Setup finished. Now run run.bat or npm.cmd run dev
pause
exit /b 0
:fail
echo.
echo Setup stopped because of an error above. Check .env MySQL settings.
pause
exit /b 1
