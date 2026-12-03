# Portable Windows Codex Desktop launcher with AgentDuo Mux bridge.
# Supports detached interactive launch via Windows Task Scheduler so AI Agents
# (whose child processes are terminated when commands exit) can start/restart CX cleanly.

$ErrorActionPreference = 'Stop'

$scriptPath = $MyInvocation.MyCommand.Path
$srcDir = Split-Path -Parent $scriptPath
$agentduoDir = Split-Path -Parent $srcDir
$projectRoot = Split-Path -Parent $agentduoDir
$chatgptAlias = Join-Path $env:LOCALAPPDATA 'Microsoft\WindowsApps\chatgpt-desktop.exe'
$logsDir = Join-Path $agentduoDir 'logs'
$lastLaunchFile = Join-Path $logsDir 'start-cx.last.json'
$localEndpointFile = Join-Path $agentduoDir 'mux-endpoint.json'
$globalEndpointFile = Join-Path $env:USERPROFILE '.agentduo\mux-endpoint.json'

function Show-Usage {
    @"
AgentDuo Windows Codex Desktop Launcher

Usage:
  .agentduo\start-cx.cmd [options] [-- <chatgpt-desktop args...>]

Options:
  --restart                 Close running Codex Desktop first, then relaunch with Mux bridge
  --no-wait                 Return immediately after launching without waiting for Mux ONLINE
  --wait-timeout <seconds>  Max seconds to wait for Codex Desktop & Mux readiness (default: 30)
  --no-detach               Launch directly in current process instead of Task Scheduler
  -h, --help                Show this help
"@
}

function Normalize-PathKey {
    param([string]$PathValue)
    if ([string]::IsNullOrWhiteSpace($PathValue)) { return '' }
    try {
        $resolved = (Resolve-Path -LiteralPath $PathValue -ErrorAction Stop).ProviderPath
    } catch {
        $resolved = [System.IO.Path]::GetFullPath($PathValue)
    }
    $resolved = $resolved -replace '^\\\\\?\\', ''
    $resolved = $resolved.TrimEnd('\', '/')
    if ($resolved -match '^[a-zA-Z]:$') { $resolved += '\' }
    return $resolved.ToLowerInvariant()
}

function Get-CurrentSessionId {
    return (Get-Process -Id $PID).SessionId
}

function Get-SessionChatGptProcesses {
    param([int]$SessionId)
    return @(Get-Process -Name 'ChatGPT' -ErrorAction SilentlyContinue | Where-Object { $_.SessionId -eq $SessionId })
}

function Test-PidAlive {
    param([int]$ProcessId)
    if ($ProcessId -le 0) { return $false }
    return $null -ne (Get-Process -Id $ProcessId -ErrorAction SilentlyContinue)
}

function Read-EndpointInfo {
    param([string]$PathValue)
    if (-not (Test-Path -LiteralPath $PathValue)) { return $null }
    try {
        $raw = Get-Content -LiteralPath $PathValue -Raw -Encoding UTF8 -ErrorAction Stop
        $data = $raw | ConvertFrom-Json -ErrorAction Stop
        if ($null -eq $data -or $null -eq $data.pid -or $null -eq $data.port) { return $null }
        $procId = [int]$data.pid
        return [PSCustomObject]@{
            Path     = $PathValue
            Pid      = $procId
            Port     = [int]$data.port
            StateDir = [string]$data.stateDir
            Alive    = (Test-PidAlive -ProcessId $procId)
        }
    } catch {
        return $null
    }
}

function Write-JsonAtomic {
    param(
        [string]$TargetPath,
        [object]$Payload
    )
    $parent = Split-Path -Parent $TargetPath
    if (-not (Test-Path -LiteralPath $parent)) {
        New-Item -ItemType Directory -Path $parent -Force | Out-Null
    }
    $tmpPath = "$TargetPath.$PID.tmp"
    $json = $Payload | ConvertTo-Json -Depth 5
    [System.IO.File]::WriteAllText($tmpPath, $json, [System.Text.UTF8Encoding]::new($false))
    Move-Item -LiteralPath $tmpPath -Destination $TargetPath -Force
}

function Import-CmdEnv {
    param([string]$CmdFile)
    if (-not (Test-Path -LiteralPath $CmdFile)) { return }
    $marker = '__AGENTDUO_ENV_START__'
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = 'cmd.exe'
    $psi.Arguments = "/d /c `"call `"$CmdFile`" >nul 2>&1 && echo $marker&& set`""
    $psi.UseShellExecute = $false
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $psi.CreateNoWindow = $true

    $proc = [System.Diagnostics.Process]::Start($psi)
    $stdout = $proc.StandardOutput.ReadToEnd()
    $proc.WaitForExit(10000) | Out-Null

    $skip = @('PROMPT', 'ERRORLEVEL', 'COMSPEC', 'CMDCMDLINE', 'CMDEXTVERSION', 'PATHEXT')
    $inEnv = $false
    foreach ($rawLine in ($stdout -split "`r?`n")) {
        if (-not $inEnv) {
            if ($rawLine.Trim() -eq $marker) { $inEnv = $true }
            continue
        }
        $idx = $rawLine.IndexOf('=')
        if ($idx -le 0) { continue }
        $name = $rawLine.Substring(0, $idx)
        $val = $rawLine.Substring($idx + 1)
        if ($name.StartsWith('=')) { continue }
        if ($skip -contains $name.ToUpperInvariant()) { continue }
        $existing = [Environment]::GetEnvironmentVariable($name, 'Process')
        if ($existing -ne $val) {
            [Environment]::SetEnvironmentVariable($name, $val, 'Process')
        }
    }
}

function Format-WindowsArg {
    param([string]$Value)
    if ($null -eq $Value) { return '""' }
    if ($Value -eq '') { return '""' }
    if ($Value -notmatch '[\s"]') { return $Value }
    $escaped = $Value -replace '(\\*)"', '$1$1\"'
    $escaped = $escaped -replace '(\\+)$', '$1$1'
    return '"' + $escaped + '"'
}

function Invoke-DirectLaunch {
    param(
        [string]$LaunchId,
        [string]$ProxyOverride,
        [string[]]$PassthroughArgs
    )

    $record = [ordered]@{
        launchId   = $LaunchId
        ok         = $false
        launchedAt = (Get-Date).ToString('o')
        appAlias   = $chatgptAlias
        muxBridge  = $null
        realCodex  = $null
        proxy      = $null
        args       = @()
        error      = $null
    }

    try {
        if (-not (Test-Path -LiteralPath $chatgptAlias)) {
            throw "chatgpt-desktop.exe not found in $env:LOCALAPPDATA\Microsoft\WindowsApps. Please install Codex Desktop and enable its App Execution Alias."
        }

        $proxyEnvCmd = Join-Path $agentduoDir 'proxy.env.cmd'
        if (Test-Path -LiteralPath $proxyEnvCmd) {
            Import-CmdEnv -CmdFile $proxyEnvCmd
        }

        $effectiveProxyOverride = $ProxyOverride
        if ([string]::IsNullOrWhiteSpace($effectiveProxyOverride) -and -not [string]::IsNullOrWhiteSpace($env:AGENTDUO_PROXY)) {
            $effectiveProxyOverride = $env:AGENTDUO_PROXY
        }
        if (-not [string]::IsNullOrWhiteSpace($effectiveProxyOverride)) {
            $env:HTTPS_PROXY = $effectiveProxyOverride
            $env:HTTP_PROXY = $effectiveProxyOverride
            $env:ALL_PROXY = $effectiveProxyOverride
            if ([string]::IsNullOrWhiteSpace($env:NO_PROXY)) {
                $env:NO_PROXY = 'localhost,127.0.0.1,::1'
            }
        }

        $muxBin = Join-Path $agentduoDir 'bin\agentduo-codex-mux.exe'
        if (Test-Path -LiteralPath $muxBin) {
            $pkg = Get-AppxPackage -Name 'OpenAI.Codex' -ErrorAction SilentlyContinue |
                Sort-Object Version -Descending |
                Select-Object -First 1
            if ($pkg -and $pkg.InstallLocation) {
                $realCodex = Join-Path $pkg.InstallLocation 'app\resources\codex.exe'
                if (Test-Path -LiteralPath $realCodex) {
                    $env:CODEX_CLI_PATH = $muxBin
                    $env:AGENTDUO_REAL_CODEX_BIN = $realCodex
                    $record.muxBridge = $muxBin
                    $record.realCodex = $realCodex
                }
            }
        }

        $launchArgs = New-Object System.Collections.Generic.List[string]
        if (-not [string]::IsNullOrWhiteSpace($env:HTTPS_PROXY)) {
            $record.proxy = $env:HTTPS_PROXY
            $launchArgs.Add("--proxy-server=$($env:HTTPS_PROXY)")
        }
        foreach ($argItem in $PassthroughArgs) {
            if ($null -ne $argItem -and $argItem -ne '') {
                $launchArgs.Add($argItem)
            }
        }
        $record.args = @($launchArgs.ToArray())

        if ($launchArgs.Count -gt 0) {
            $formattedArgs = ($launchArgs | ForEach-Object { Format-WindowsArg $_ }) -join ' '
            Start-Process -FilePath $chatgptAlias -ArgumentList $formattedArgs -WorkingDirectory $projectRoot | Out-Null
        } else {
            Start-Process -FilePath $chatgptAlias -WorkingDirectory $projectRoot | Out-Null
        }

        $record.ok = $true
    } catch {
        $record.error = $_.Exception.Message
    }

    if (-not [string]::IsNullOrWhiteSpace($LaunchId)) {
        try {
            Write-JsonAtomic -TargetPath $lastLaunchFile -Payload $record
        } catch {
            # Best-effort status handoff.
        }
    }

    return [PSCustomObject]$record
}

function Stop-ExistingCodexDesktop {
    param([int]$SessionId)

    $running = Get-SessionChatGptProcesses -SessionId $SessionId
    if ($running.Count -eq 0) { return }

    Write-Host "[AgentDuo] Closing existing Codex Desktop instance ($($running.Count) process(es))..."

    foreach ($proc in $running) {
        try {
            if ($proc.MainWindowHandle -ne [IntPtr]::Zero) {
                $proc.CloseMainWindow() | Out-Null
            }
        } catch {
            # Ignore already-exited processes.
        }
    }

    # Wait up to 3s for graceful exit (Electron apps often minimize to tray instead of quitting).
    $deadline = (Get-Date).AddSeconds(3)
    while ((Get-Date) -lt $deadline) {
        if ((Get-SessionChatGptProcesses -SessionId $SessionId).Count -eq 0) { break }
        Start-Sleep -Milliseconds 200
    }

    $remaining = Get-SessionChatGptProcesses -SessionId $SessionId
    if ($remaining.Count -gt 0) {
        foreach ($proc in $remaining) {
            try {
                Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
            } catch {
                # Ignore already-exited processes.
            }
        }
    }

    # Wait up to 5s for all ChatGPT.exe processes to fully terminate.
    $killDeadline = (Get-Date).AddSeconds(5)
    while ((Get-Date) -lt $killDeadline) {
        if ((Get-SessionChatGptProcesses -SessionId $SessionId).Count -eq 0) { break }
        Start-Sleep -Milliseconds 200
    }

    $stillAlive = Get-SessionChatGptProcesses -SessionId $SessionId
    if ($stillAlive.Count -gt 0) {
        $pids = ($stillAlive | ForEach-Object { $_.Id }) -join ', '
        throw "Failed to terminate existing Codex Desktop process(es): PID=$pids"
    }

    # Allow mux child processes spawned by Codex Desktop up to 3s to exit cleanly on stdio EOF.
    $muxDeadline = (Get-Date).AddSeconds(3)
    while ((Get-Date) -lt $muxDeadline) {
        $muxProcs = @(Get-Process -Name 'agentduo-codex-mux' -ErrorAction SilentlyContinue | Where-Object { $_.SessionId -eq $SessionId })
        if ($muxProcs.Count -eq 0) { break }
        Start-Sleep -Milliseconds 200
    }

    $lingeringMux = @(Get-Process -Name 'agentduo-codex-mux' -ErrorAction SilentlyContinue | Where-Object { $_.SessionId -eq $SessionId })
    foreach ($m in $lingeringMux) {
        try {
            Stop-Process -Id $m.Id -Force -ErrorAction SilentlyContinue
        } catch {
            # Ignore.
        }
    }
}

function Invoke-DetachedLaunchViaTaskScheduler {
    param(
        [string]$LaunchId,
        [string]$ProxyOverride,
        [string[]]$PassthroughArgs
    )

    $payloadObj = [ordered]@{
        launchId      = $LaunchId
        proxyOverride = $ProxyOverride
        passthrough   = @($PassthroughArgs)
    }
    $payloadJson = $payloadObj | ConvertTo-Json -Depth 4 -Compress
    $payloadB64 = [Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes($payloadJson))

    $taskName = "AgentDuoStartCX_$($LaunchId.Substring(0, 8))"
    $psExe = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
    $taskArg = "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$scriptPath`" --direct --payload $payloadB64"
    $userId = if (-not [string]::IsNullOrWhiteSpace($env:USERDOMAIN)) {
        "$env:USERDOMAIN\$env:USERNAME"
    } else {
        $env:USERNAME
    }

    $action = New-ScheduledTaskAction -Execute $psExe -Argument $taskArg -WorkingDirectory $projectRoot
    $principal = New-ScheduledTaskPrincipal -UserId $userId -LogonType Interactive -RunLevel Limited
    $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 5)

    $registered = $false
    try {
        Register-ScheduledTask -TaskName $taskName -Action $action -Principal $principal -Settings $settings -Force | Out-Null
        $registered = $true
        Start-ScheduledTask -TaskName $taskName

        # Wait up to 10s for --direct to write its status handoff with matching launchId.
        $handoffDeadline = (Get-Date).AddSeconds(10)
        $launchResult = $null
        while ((Get-Date) -lt $handoffDeadline) {
            if (Test-Path -LiteralPath $lastLaunchFile) {
                try {
                    $candidate = Get-Content -LiteralPath $lastLaunchFile -Raw -Encoding UTF8 -ErrorAction Stop | ConvertFrom-Json -ErrorAction Stop
                    if ($candidate.launchId -eq $LaunchId) {
                        $launchResult = $candidate
                        break
                    }
                } catch {
                    # File may still be flushing.
                }
            }
            Start-Sleep -Milliseconds 200
        }

        if ($null -eq $launchResult) {
            throw "Timed out waiting for scheduled task '$taskName' to report launch status."
        }
        return $launchResult
    } finally {
        if ($registered) {
            try {
                Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction SilentlyContinue
            } catch {
                # Best-effort cleanup.
            }
        }
    }
}

# ---- Parse CLI arguments ----
$restartExisting = $false
$noWait = $false
$noDetach = $false
$waitTimeoutSec = 30
$isDirect = $false
$payloadB64 = $null
$passthrough = New-Object System.Collections.Generic.List[string]
$endOfOptions = $false

for ($i = 0; $i -lt $args.Count; $i++) {
    $arg = [string]$args[$i]
    if ($endOfOptions) {
        $passthrough.Add($arg)
        continue
    }
    switch ($arg) {
        '--' {
            $endOfOptions = $true
        }
        '-h' {
            Show-Usage
            exit 0
        }
        '--help' {
            Show-Usage
            exit 0
        }
        '--restart' {
            $restartExisting = $true
        }
        '-restart' {
            $restartExisting = $true
        }
        '--no-wait' {
            $noWait = $true
        }
        '--no-detach' {
            $noDetach = $true
        }
        '--wait-timeout' {
            if ($i + 1 -ge $args.Count) {
                Write-Error '[AgentDuo] Missing value for --wait-timeout'
                exit 1
            }
            $i++
            $parsed = 0
            if (-not [int]::TryParse([string]$args[$i], [ref]$parsed) -or $parsed -le 0) {
                Write-Error '[AgentDuo] --wait-timeout must be a positive integer'
                exit 1
            }
            $waitTimeoutSec = $parsed
        }
        '--direct' {
            $isDirect = $true
        }
        '--payload' {
            if ($i + 1 -ge $args.Count) {
                Write-Error '[AgentDuo] Missing value for --payload'
                exit 1
            }
            $i++
            $payloadB64 = [string]$args[$i]
        }
        default {
            $passthrough.Add($arg)
        }
    }
}

# ---- Inner detached execution mode ----
if ($isDirect) {
    $launchId = $null
    $proxyOverride = $env:AGENTDUO_PROXY
    $directPassthrough = @($passthrough.ToArray())

    if (-not [string]::IsNullOrWhiteSpace($payloadB64)) {
        $jsonText = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($payloadB64))
        $payload = $jsonText | ConvertFrom-Json
        $launchId = [string]$payload.launchId
        $proxyOverride = [string]$payload.proxyOverride
        $directPassthrough = @($payload.passthrough)
    }

    $res = Invoke-DirectLaunch -LaunchId $launchId -ProxyOverride $proxyOverride -PassthroughArgs $directPassthrough
    if (-not $res.ok) {
        Write-Error "[AgentDuo] Direct launch failed: $($res.error)"
        exit 1
    }
    exit 0
}

# ---- Outer mode ----
if (-not (Test-Path -LiteralPath $chatgptAlias)) {
    Write-Host "[AgentDuo] chatgpt-desktop.exe not found in $env:LOCALAPPDATA\Microsoft\WindowsApps."
    Write-Host '[AgentDuo] Please install Codex Desktop and enable its App Execution Alias.'
    exit 1
}

$sessionId = Get-CurrentSessionId
$existingChatGpt = Get-SessionChatGptProcesses -SessionId $sessionId

# Snapshot existing Mux PID before closing CX so we can verify a fresh Mux PID after relaunch.
$oldMuxPids = New-Object System.Collections.Generic.HashSet[int]
foreach ($epPath in @($localEndpointFile, $globalEndpointFile)) {
    $epInfo = Read-EndpointInfo -PathValue $epPath
    if ($epInfo -and $epInfo.Alive) {
        [void]$oldMuxPids.Add($epInfo.Pid)
    }
}

if ($existingChatGpt.Count -gt 0) {
    if ($restartExisting) {
        Stop-ExistingCodexDesktop -SessionId $sessionId
    } else {
        $pidsText = ($existingChatGpt | ForEach-Object { $_.Id }) -join ', '
        Write-Host "[AgentDuo] Codex Desktop is already running (PID=$pidsText)."
        Write-Host '[AgentDuo] Quit it first so CODEX_CLI_PATH can take effect, or run: .agentduo\start-cx.cmd --restart'
        exit 1
    }
}

$launchId = [Guid]::NewGuid().ToString('N')
$launchMode = 'task-scheduler-detached'
$launchInfo = $null

if ($noDetach) {
    $launchMode = 'direct'
    $launchInfo = Invoke-DirectLaunch -LaunchId $launchId -ProxyOverride $env:AGENTDUO_PROXY -PassthroughArgs $passthrough.ToArray()
} else {
    try {
        $launchInfo = Invoke-DetachedLaunchViaTaskScheduler -LaunchId $launchId -ProxyOverride $env:AGENTDUO_PROXY -PassthroughArgs $passthrough.ToArray()
    } catch {
        Write-Host "[AgentDuo] Warning: detached Task Scheduler launch unavailable ($($_.Exception.Message)); falling back to direct launch."
        $launchMode = 'direct-fallback'
        $launchInfo = Invoke-DirectLaunch -LaunchId $launchId -ProxyOverride $env:AGENTDUO_PROXY -PassthroughArgs $passthrough.ToArray()
    }
}

if (-not $launchInfo.ok) {
    Write-Host "[AgentDuo] Failed to launch Codex Desktop: $($launchInfo.error)"
    exit 1
}

$muxExpected = -not [string]::IsNullOrWhiteSpace([string]$launchInfo.muxBridge)
$localStateKey = Normalize-PathKey -PathValue $agentduoDir
$newChatGptPid = $null
$readyMux = $null

if (-not $noWait) {
    $waitDeadline = (Get-Date).AddSeconds($waitTimeoutSec)
    while ((Get-Date) -lt $waitDeadline) {
        if ($null -eq $newChatGptPid) {
            $procs = Get-SessionChatGptProcesses -SessionId $sessionId
            if ($procs.Count -gt 0) {
                # Prefer the top-level process (has a window or lowest/earliest start time).
                $primary = $procs | Sort-Object StartTime -ErrorAction SilentlyContinue | Select-Object -First 1
                if ($primary) { $newChatGptPid = $primary.Id }
            }
        }

        if ($muxExpected) {
            $ep = Read-EndpointInfo -PathValue $localEndpointFile
            if ($ep -and $ep.Alive -and (-not $oldMuxPids.Contains($ep.Pid)) -and ((Normalize-PathKey $ep.StateDir) -eq $localStateKey)) {
                # Confirm end-to-end IPC readiness via cx-send.mjs --status --json
                $cxSend = Join-Path $srcDir 'cx-send.mjs'
                if (Test-Path -LiteralPath $cxSend) {
                    $statusOut = & node $cxSend --status --json 2>$null
                    if ($LASTEXITCODE -eq 0 -and -not [string]::IsNullOrWhiteSpace(($statusOut -join ''))) {
                        try {
                            $parsedStatus = ($statusOut -join "`n") | ConvertFrom-Json
                            if ($parsedStatus.ok -and (-not $oldMuxPids.Contains([int]$parsedStatus.pid))) {
                                $readyMux = $parsedStatus
                                break
                            }
                        } catch {
                            # Keep polling until clean status response.
                        }
                    }
                } else {
                    $readyMux = [PSCustomObject]@{ pid = $ep.Pid; port = $ep.Port; endpoint = $ep.Path }
                    break
                }
            }
        } elseif ($null -ne $newChatGptPid) {
            break
        }

        Start-Sleep -Milliseconds 500
    }
}

Write-Host '[AgentDuo] Launched Codex Desktop'
Write-Host "  Mode        : $launchMode"
Write-Host "  App         : $($launchInfo.appAlias)"
Write-Host "  ChatGPT PID : $(if ($newChatGptPid) { $newChatGptPid } else { 'starting...' }) (SessionId=$sessionId)"
Write-Host "  Mux Bridge  : $(if ($launchInfo.muxBridge) { $launchInfo.muxBridge } else { 'disabled' })"
Write-Host "  Real Codex  : $(if ($launchInfo.realCodex) { $launchInfo.realCodex } else { 'auto' })"
Write-Host "  Proxy       : $(if ($launchInfo.proxy) { $launchInfo.proxy } else { 'none' })"

if ($noWait) {
    Write-Host '  Mux Status  : skipped (--no-wait)'
    exit 0
}

if ($muxExpected) {
    if ($null -ne $readyMux) {
        Write-Host "  Mux Status  : ONLINE (PID=$($readyMux.pid), 127.0.0.1:$($readyMux.port))"
        Write-Host "  Endpoint    : $($readyMux.endpoint)"
        exit 0
    } else {
        Write-Host "  Mux Status  : TIMEOUT after ${waitTimeoutSec}s (Codex Desktop may still be starting; run 'node .agentduo/src/cx-send.mjs --status' to check)"
        exit 1
    }
}

if ($null -eq $newChatGptPid) {
    Write-Host "  App Status  : TIMEOUT waiting for ChatGPT.exe after ${waitTimeoutSec}s"
    exit 1
}

exit 0
