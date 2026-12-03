@echo off
setlocal

rem Portable Windows Codex Desktop launcher with AgentDuo Mux bridge.
rem Works from double-click, terminal, or AI Agent (detached via Task Scheduler).
set "AGENTDUO_DIR=%~dp0"
if "%AGENTDUO_DIR:~-1%"=="\" set "AGENTDUO_DIR=%AGENTDUO_DIR:~0,-1%"

set "PS_LAUNCHER=%AGENTDUO_DIR%\src\start-cx.ps1"
if not exist "%PS_LAUNCHER%" (
    echo [AgentDuo] Missing launcher script: %PS_LAUNCHER%
    exit /b 1
)

powershell -NoProfile -ExecutionPolicy Bypass -File "%PS_LAUNCHER%" %*
exit /b %ERRORLEVEL%
