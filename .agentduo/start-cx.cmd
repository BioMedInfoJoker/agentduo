@echo off
setlocal

rem Portable Codex Desktop launcher with AgentDuo Mux bridge.
rem Works from any project directory without editing hardcoded paths.
set "AGENTDUO_DIR=%~dp0"
if "%AGENTDUO_DIR:~-1%"=="\" set "AGENTDUO_DIR=%AGENTDUO_DIR:~0,-1%"

set "CHATGPT_ALIAS=%LOCALAPPDATA%\Microsoft\WindowsApps\chatgpt-desktop.exe"
if not exist "%CHATGPT_ALIAS%" (
    echo [AgentDuo] chatgpt-desktop.exe not found in %LOCALAPPDATA%\Microsoft\WindowsApps.
    echo [AgentDuo] Please install Codex Desktop and enable its App Execution Alias.
    pause
    exit /b 1
)

rem Optional local proxy config: copy proxy.env.cmd.example to proxy.env.cmd if needed.
if exist "%AGENTDUO_DIR%\proxy.env.cmd" call "%AGENTDUO_DIR%\proxy.env.cmd"

rem Allow one-off proxy override via AGENTDUO_PROXY if set.
if defined AGENTDUO_PROXY (
    set "HTTPS_PROXY=%AGENTDUO_PROXY%"
    set "HTTP_PROXY=%AGENTDUO_PROXY%"
    set "ALL_PROXY=%AGENTDUO_PROXY%"
    if not defined NO_PROXY set "NO_PROXY=localhost,127.0.0.1,::1"
)

rem Attach AgentDuo Mux bridge (process-scoped, falls back cleanly if unavailable).
set "AGENTDUO_MUX_BIN=%AGENTDUO_DIR%\bin\agentduo-codex-mux.exe"
if not exist "%AGENTDUO_MUX_BIN%" goto :launch
for /f "usebackq delims=" %%i in (`powershell -NoProfile -Command "(Get-AppxPackage -Name OpenAI.Codex).InstallLocation"`) do set "CODEX_PKG=%%i"
if not defined CODEX_PKG goto :launch
if not exist "%CODEX_PKG%\app\resources\codex.exe" goto :launch
set "CODEX_CLI_PATH=%AGENTDUO_MUX_BIN%"
set "AGENTDUO_REAL_CODEX_BIN=%CODEX_PKG%\app\resources\codex.exe"

:launch
if defined HTTPS_PROXY (
    start "" "%CHATGPT_ALIAS%" --proxy-server=%HTTPS_PROXY% %*
) else (
    start "" "%CHATGPT_ALIAS%" %*
)
