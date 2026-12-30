@echo off
chcp 65001 >nul
title kk-Ai ExamBoost
cd /d "%~dp0"

where python >nul 2>nul
if %errorlevel% neq 0 (
  echo [X] 未检测到 Python。
  echo     请到 https://www.python.org/downloads/ 安装，
  echo     安装时务必勾选 "Add Python to PATH"。
  echo.
  pause
  exit /b 1
)

echo ======================================
echo   kk-Ai ExamBoost 启动中（端口 3000）
echo ======================================
echo.

rem 后台最小化窗口启动服务
start "ExamBoost Server" /min cmd /c "python server.py --port 3000"

rem 等服务起来再开浏览器
timeout /t 2 /nobreak >nul
start "" http://localhost:3000

echo.
echo [√] 已启动并在浏览器打开 http://localhost:3000
echo     手机连同一 WiFi 可访问本窗口提示的局域网地址。
echo     停止服务：任务管理器结束 python.exe，或任务栏 ExamBoost Server 窗口。
echo.
pause
