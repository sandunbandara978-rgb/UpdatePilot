<#
.SYNOPSIS
    UpdatePilot Standalone Windows Client (Zero-Dependency PowerShell Edition)
.DESCRIPTION
    Works natively on ANY Windows 10/11 machine. Does NOT require Node.js, Git, or Python.
    Uses native Windows PowerShell and Windows Package Manager (WinGet).
.EXAMPLE
    .\UpdatePilot-Client.ps1 -Pair UP-123456 -Server http://172.20.10.4:3000
    .\UpdatePilot-Client.ps1 -Scan
    .\UpdatePilot-Client.ps1 -Service
#>

[CmdletBinding()]
param(
    [Parameter()]
    [string]$Pair = "",

    [Parameter()]
    [switch]$Scan,

    [Parameter()]
    [switch]$Service,

    [Parameter()]
    [switch]$Status,

    [Parameter()]
    [switch]$Unpair,

    [Parameter()]
    [string]$Server = ""
)

$ErrorActionPreference = "Stop"
try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch {}
$AgentVersion = "1.0.0-pwsh"

# Storage directory
$AppDataDir = [System.IO.Path]::Combine($env:LOCALAPPDATA, "UpdatePilot")
$CredPath = [System.IO.Path]::Combine($AppDataDir, "agent_credentials.json")

function Ensure-Dir {
    if (-not (Test-Path $AppDataDir)) {
        New-Item -ItemType Directory -Path $AppDataDir -Force | Out-Null
    }
}

function Save-Creds($serverUrl, $deviceId, $token) {
    Ensure-Dir
    $data = @{
        Server = $serverUrl
        DeviceId = $deviceId
        Token = $token
        PairedAt = (Get-Date).ToString("o")
        ComputerName = $env:COMPUTERNAME
    }
    $json = $data | ConvertTo-Json -Compress
    Set-Content -Path $CredPath -Value $json -Force
}

function Load-Creds {
    if (Test-Path $CredPath) {
        try {
            $raw = Get-Content -Path $CredPath -Raw
            return $raw | ConvertFrom-Json
        } catch {
            return $null
        }
    }
    return $null
}

function Parse-WinGetTable($rawOutput) {
    if (-not $rawOutput) { return @() }
    $lines = $rawOutput -split "`r?`n"
    $separatorIdx = -1
    $headerLine = ""

    for ($i = 0; $i -lt $lines.Length; $i++) {
        if ($lines[$i] -match "^-{5,}") {
            $separatorIdx = $i
            $headerLine = $lines[$i - 1]
            break
        }
    }

    if ($separatorIdx -eq -1 -or -not $headerLine) { return @() }

    $nameCol = $headerLine.IndexOf("Name")
    $idCol = $headerLine.IndexOf("Id")
    $verCol = $headerLine.IndexOf("Version")
    $availCol = $headerLine.IndexOf("Available")
    $srcCol = $headerLine.IndexOf("Source")

    $rows = [System.Collections.Generic.List[PSObject]]::new()

    for ($i = $separatorIdx + 1; $i -lt $lines.Length; $i++) {
        $line = $lines[$i]
        if ([string]::IsNullOrWhiteSpace($line)) { continue }
        if ($line -like "*<additional entries truncated*" -or $line -like "*agreements*" -or $line -match "^\d+\s+upgrades?\s+available") { continue }

        try {
            $name = ""
            $id = $null
            $ver = ""
            $avail = $null
            $source = $null

            if ($idCol -ne -1 -and $verCol -ne -1) {
                $name = $line.Substring($nameCol, $idCol - $nameCol).Trim()
                $rawId = $line.Substring($idCol, $verCol - $idCol).Trim()
                if ($rawId -and -not ($rawId -like "ARP\*")) { $id = $rawId }

                if ($availCol -ne -1) {
                    $ver = $line.Substring($verCol, $availCol - $verCol).Trim()
                    if ($srcCol -ne -1 -and $line.Length -gt $srcCol) {
                        $rawAvail = $line.Substring($availCol, $srcCol - $availCol).Trim()
                        if ($rawAvail) { $avail = $rawAvail }
                        $source = $line.Substring($srcCol).Trim()
                    } elseif ($line.Length -gt $availCol) {
                        $rawAvail = $line.Substring($availCol).Trim()
                        if ($rawAvail) { $avail = $rawAvail }
                    }
                } else {
                    $ver = $line.Substring($verCol).Trim()
                }
            }

            if ($name -and $ver) {
                $rows.Add([PSCustomObject]@{
                    name = $name
                    packageId = $id
                    installedVersion = $ver
                    availableVersion = $avail
                    source = if ($source) { $source } elseif ($id) { "winget" } else { "local" }
                })
            }
        } catch {}
    }

    return $rows
}

function Get-WinGetApps {
    Write-Host "[UpdatePilot] Inspecting installed software & available upgrades via WinGet..." -ForegroundColor Cyan
    $wingetCheck = (Get-Command winget -ErrorAction SilentlyContinue)
    if (-not $wingetCheck) {
        Write-Host "[ERROR] winget.exe not found. WinGet is required." -ForegroundColor Red
        return @()
    }

    $prevEncoding = [Console]::OutputEncoding
    try {
        [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
        $rawList = & winget list --accept-source-agreements 2>$null
        $rawUpgrade = & winget upgrade --accept-source-agreements 2>$null
    } finally {
        [Console]::OutputEncoding = $prevEncoding
    }

    $installed = Parse-WinGetTable $rawList
    $upgradable = Parse-WinGetTable $rawUpgrade

    $upgradeMap = @{}
    foreach ($u in $upgradable) {
        if ($u.packageId -and $u.availableVersion) {
            $upgradeMap[$u.packageId.ToLower()] = $u.availableVersion
        }
    }

    foreach ($app in $installed) {
        if ($app.packageId -and $upgradeMap.ContainsKey($app.packageId.ToLower())) {
            $app.availableVersion = $upgradeMap[$app.packageId.ToLower()]
        }
    }

    return $installed
}

# --- Actions ---

if ($Unpair) {
    if (Test-Path $CredPath) {
        Remove-Item $CredPath -Force
        Write-Host "[OK] Host unpaired and credentials removed." -ForegroundColor Green
    } else {
        Write-Host "Host is not currently paired." -ForegroundColor Yellow
    }
    exit 0
}

if ($Status) {
    Write-Host "=== UpdatePilot Standalone Client ($AgentVersion) ===" -ForegroundColor White -BackgroundColor DarkBlue
    Write-Host "Host: $env:COMPUTERNAME ($([System.Environment]::OSVersion.VersionString))"
    $creds = Load-Creds
    if ($creds) {
        Write-Host "Status: Paired" -ForegroundColor Green
        Write-Host "Device ID: $($creds.DeviceId)"
        Write-Host "Server:    $($creds.Server)"
        Write-Host "Paired At: $($creds.PairedAt)"
    } else {
        Write-Host "Status: Not Paired" -ForegroundColor Yellow
        Write-Host "Run with -Pair <CODE> -Server <URL> to connect this computer."
    }
    exit 0
}

if ($Pair) {
    if (-not $Server) {
        $Server = "http://localhost:3000"
    }
    $Server = $Server.TrimEnd('/')

    Write-Host "[UpdatePilot] Pairing $env:COMPUTERNAME with $Server using code $Pair..." -ForegroundColor Cyan

    $body = @{
        pairingCode = $Pair.Trim()
        deviceName = $env:COMPUTERNAME
        osVersion = "Windows ($([System.Environment]::OSVersion.VersionString)) $([System.Environment]::GetEnvironmentVariable('PROCESSOR_ARCHITECTURE'))"
        agentVersion = $AgentVersion
    } | ConvertTo-Json

    try {
        $resp = Invoke-RestMethod -Uri "$Server/api/v1/devices/pair" -Method POST -Body $body -ContentType "application/json"
        if ($resp.success) {
            Save-Creds -serverUrl $Server -deviceId $resp.data.deviceId -token $resp.data.token
            Write-Host "[OK] Successfully paired host: $env:COMPUTERNAME!" -ForegroundColor Green
            Write-Host "Device ID: $($resp.data.deviceId)" -ForegroundColor Gray

            # Auto-run initial scan
            Write-Host "[UpdatePilot] Synchronizing initial software inventory..." -ForegroundColor Cyan
            $apps = Get-WinGetApps
            $scanPayload = @{
                scanJobId = "initial_scan_" + [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
                applications = $apps
            } | ConvertTo-Json -Depth 5

            $headers = @{ "Authorization" = "Bearer $($resp.data.token)" }
            $scanRes = Invoke-RestMethod -Uri "$Server/api/v1/agent/scans/submit" -Method POST -Body $scanPayload -ContentType "application/json" -Headers $headers
            Write-Host "[OK] Software inventory synchronized: $($apps.Count) applications discovered!" -ForegroundColor Green
        } else {
            Write-Host "[ERROR] Pairing failed: $($resp.error.message)" -ForegroundColor Red
            exit 1
        }
    } catch {
        Write-Host "[ERROR] Failed to communicate with $Server : $($_.Exception.Message)" -ForegroundColor Red
        exit 1
    }
    if (-not $Service) {
        exit 0
    }
}

# Scan or Service requires pairing credentials
$creds = Load-Creds
if (-not $creds) {
    Write-Host "[ERROR] This machine is not paired. Run with -Pair <CODE> -Server <URL> first." -ForegroundColor Red
    exit 1
}

$headers = @{ "Authorization" = "Bearer $($creds.Token)" }

if ($Scan -and -not $Pair) {
    $apps = Get-WinGetApps
    $scanPayload = @{
        scanJobId = "manual_scan_" + [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
        applications = $apps
    } | ConvertTo-Json -Depth 5

    try {
        $scanRes = Invoke-RestMethod -Uri "$($creds.Server)/api/v1/agent/scans/submit" -Method POST -Body $scanPayload -ContentType "application/json" -Headers $headers
        Write-Host "[OK] Scan submitted: $($apps.Count) applications recorded on server!" -ForegroundColor Green
    } catch {
        Write-Host "[ERROR] Scan submission failed: $($_.Exception.Message)" -ForegroundColor Red
    }
    if (-not $Service) {
        exit 0
    }
}

function Start-LocalIdentityBridge($creds, $agentVer) {
    try {
        $identityJson = (@{
            computerName = $env:COMPUTERNAME
            deviceId = $creds.DeviceId
            server = $creds.Server.TrimEnd('/')
            agentVersion = $agentVer
        } | ConvertTo-Json -Compress)

        $rs = [runspacefactory]::CreateRunspace()
        $rs.Open()
        $ps = [powershell]::Create()
        $ps.Runspace = $rs
        [void]$ps.AddScript({
            param($payloadJson)
            try {
                $listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, 47832)
                $listener.Start()
                while ($true) {
                    $client = $listener.AcceptTcpClient()
                    try {
                        $stream = $client.GetStream()
                        $reader = New-Object System.IO.StreamReader($stream, [System.Text.Encoding]::ASCII, $false, 1024, $true)
                        $requestLine = $reader.ReadLine()
                        while ($true) {
                            $headerLine = $reader.ReadLine()
                            if ([string]::IsNullOrEmpty($headerLine)) { break }
                        }
                        $isOptions = $requestLine -and $requestLine.StartsWith("OPTIONS ")
                        $isIdentity = $requestLine -and ($requestLine -match "^GET\s+/identity")
                        $cors = "Access-Control-Allow-Origin: *`r`nAccess-Control-Allow-Private-Network: true`r`nAccess-Control-Allow-Methods: GET, OPTIONS`r`nAccess-Control-Allow-Headers: Content-Type`r`nConnection: close`r`n"
                        if ($isOptions) {
                            $resp = "HTTP/1.1 204 No Content`r`n" + $cors + "`r`n"
                        } elseif ($isIdentity) {
                            $bytesLen = [System.Text.Encoding]::UTF8.GetByteCount($payloadJson)
                            $resp = "HTTP/1.1 200 OK`r`nContent-Type: application/json; charset=utf-8`r`nContent-Length: $bytesLen`r`nCache-Control: no-store`r`n" + $cors + "`r`n" + $payloadJson
                        } else {
                            $resp = "HTTP/1.1 404 Not Found`r`nContent-Length: 0`r`n" + $cors + "`r`n"
                        }
                        $outBytes = [System.Text.Encoding]::UTF8.GetBytes($resp)
                        $stream.Write($outBytes, 0, $outBytes.Length)
                        $stream.Flush()
                    } catch {} finally {
                        $client.Close()
                    }
                }
            } catch {}
        }).AddArgument($identityJson)
        [void]$ps.BeginInvoke()
        return @{ Ps = $ps; Runspace = $rs }
    } catch {
        return $null
    }
}

if ($Service) {
    $bridge = Start-LocalIdentityBridge -creds $creds -agentVer $AgentVersion
    Write-Host "[UpdatePilot Service] Continuous worker started for $($creds.ComputerName)..." -ForegroundColor Green
    Write-Host "Server: $($creds.Server) | Device ID: $($creds.DeviceId)"
    Write-Host "Press Ctrl+C to terminate."

    $lastHeartbeat = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()

    while ($true) {
        try {
            $now = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
            if ($now - $lastHeartbeat -ge 30) {
                # Dispatched heartbeat
                $hbBody = @{ status = "ONLINE"; agentVersion = $AgentVersion } | ConvertTo-Json
                Invoke-RestMethod -Uri "$($creds.Server)/api/v1/agent/heartbeat" -Method POST -Body $hbBody -ContentType "application/json" -Headers $headers | Out-Null
                $lastHeartbeat = $now
            }

            # Poll for jobs
            $poll = Invoke-RestMethod -Uri "$($creds.Server)/api/v1/agent/jobs/poll" -Method GET -Headers $headers
            if ($poll.success -and $poll.data -and $poll.data.job) {
                $job = $poll.data.job
                Write-Host "[UpdatePilot] Received $($job.type) job: $($job.id)" -ForegroundColor Cyan

                # Claim job atomically
                Invoke-RestMethod -Uri "$($creds.Server)/api/v1/agent/jobs/$($job.id)/claim" -Method POST -Headers $headers | Out-Null

                if ($job.type -eq "SCAN") {
                    $apps = Get-WinGetApps
                    $scanPayload = @{
                        scanJobId = $job.id
                        applications = $apps
                    } | ConvertTo-Json -Depth 5
                    Invoke-RestMethod -Uri "$($creds.Server)/api/v1/agent/scans/submit" -Method POST -Body $scanPayload -ContentType "application/json" -Headers $headers | Out-Null

                    $repBody = @{ status = "COMPLETED"; logs = "Discovered $($apps.Count) applications" } | ConvertTo-Json
                    Invoke-RestMethod -Uri "$($creds.Server)/api/v1/agent/jobs/$($job.id)/report" -Method POST -Body $repBody -ContentType "application/json" -Headers $headers | Out-Null
                    Write-Host "[OK] Scan job completed ($($apps.Count) apps)." -ForegroundColor Green
                } elseif ($job.type -eq "UPDATE") {
                    $pkgId = $job.payload.packageId
                    $targetVer = $job.payload.targetVersion
                    Write-Host "[UpdatePilot] Executing verified upgrade for $pkgId -> $targetVer..." -ForegroundColor Yellow

                    # Status: RUNNING
                    $runBody = @{ status = "RUNNING"; logs = "Executing WinGet upgrade for $pkgId bound to version $targetVer..." } | ConvertTo-Json
                    Invoke-RestMethod -Uri "$($creds.Server)/api/v1/agent/jobs/$($job.id)/report" -Method POST -Body $runBody -ContentType "application/json" -Headers $headers | Out-Null

                    # Execute WinGet bound strictly to target version with interactive prompts disabled
                    $argList = @("upgrade", "--id", $pkgId, "--version", $targetVer, "--exact", "--accept-source-agreements", "--accept-package-agreements", "--disable-interactivity", "--ignore-warnings", "--source", "winget")
                    $upgradeProcess = Start-Process -FilePath "winget" -ArgumentList $argList -NoNewWindow -Wait -PassThru
                    $exitCode = $upgradeProcess.ExitCode

                    # If pinned upgrade fails, retry once with latest catalog release
                    if ($exitCode -ne 0 -and $exitCode -ne 3010) {
                        Write-Host "[UpdatePilot] Pinned upgrade returned code $exitCode. Retrying with latest upstream release..." -ForegroundColor Yellow
                        $fallbackArgs = @("upgrade", "--id", $pkgId, "--exact", "--accept-source-agreements", "--accept-package-agreements", "--disable-interactivity", "--ignore-warnings", "--source", "winget")
                        $fallbackProcess = Start-Process -FilePath "winget" -ArgumentList $fallbackArgs -NoNewWindow -Wait -PassThru
                        $exitCode = $fallbackProcess.ExitCode
                    }
                    $restartRequired = ($exitCode -eq 3010)

                    if ($exitCode -eq 0 -or $restartRequired) {
                        # Status: VERIFYING - Independently rescan package version to verify
                        Write-Host "[UpdatePilot] WinGet installer finished (exit code $exitCode). Inspecting installed version..." -ForegroundColor Cyan
                        $verifyingBody = @{ status = "VERIFYING"; logs = "Inspecting installed software inventory to verify version change..." } | ConvertTo-Json
                        Invoke-RestMethod -Uri "$($creds.Server)/api/v1/agent/jobs/$($job.id)/report" -Method POST -Body $verifyingBody -ContentType "application/json" -Headers $headers | Out-Null

                        $rawList = & winget list --id $pkgId --exact --accept-source-agreements --ignore-warnings --source winget 2>$null
                        $actualInstalledVer = $null

                        if ($rawList) {
                            $listLines = $rawList -split "`r?`n"
                            foreach ($l in $listLines) {
                                if ($l -like "*$pkgId*") {
                                    $tokens = $l.Trim() -split "\s{2,}"
                                    if ($tokens.Count -ge 3 -and -not [string]::IsNullOrWhiteSpace($tokens[2])) {
                                        $actualInstalledVer = $tokens[2].Trim()
                                        break
                                    }
                                }
                            }
                        }

                        # Compare versions strictly (clean leading 'v' prefixes)
                        $cleanInstalled = if ($actualInstalledVer) { $actualInstalledVer.Trim().TrimStart('v','V') } else { "" }
                        $cleanExpected = if ($targetVer) { $targetVer.Trim().TrimStart('v','V') } else { "" }

                        if ($actualInstalledVer -and ($cleanInstalled -eq $cleanExpected)) {
                            $targetStatus = if ($restartRequired) { "RESTART_REQUIRED" } else { "COMPLETED" }
                            $repBody = @{
                                status = $targetStatus
                                exitCode = $exitCode
                                verifiedVersion = $actualInstalledVer
                                logs = "Upgrade successful and independently verified installed version: $actualInstalledVer"
                            } | ConvertTo-Json
                            Invoke-RestMethod -Uri "$($creds.Server)/api/v1/agent/jobs/$($job.id)/report" -Method POST -Body $repBody -ContentType "application/json" -Headers $headers | Out-Null
                            Write-Host "[OK] Upgrade job succeeded and verified for $pkgId ($actualInstalledVer)!" -ForegroundColor Green
                        } else {
                            $errMsg = if (-not $actualInstalledVer) {
                                "Verification failed: Package '$pkgId' was not found in installed inventory after upgrade."
                            } else {
                                "Verification failed: Detected installed version '$actualInstalledVer' does not match target version '$targetVer'."
                            }
                            Write-Host "[FAIL] $errMsg" -ForegroundColor Red
                            $repBody = @{
                                status = "FAILED"
                                exitCode = $exitCode
                                errorDetails = $errMsg
                                logs = "WinGet exited with code $exitCode, but post-install inspection failed to verify target version."
                            } | ConvertTo-Json
                            Invoke-RestMethod -Uri "$($creds.Server)/api/v1/agent/jobs/$($job.id)/report" -Method POST -Body $repBody -ContentType "application/json" -Headers $headers | Out-Null
                        }
                    } else {
                        $repBody = @{ status = "FAILED"; exitCode = $exitCode; errorDetails = "WinGet exited with code $exitCode" } | ConvertTo-Json
                        Invoke-RestMethod -Uri "$($creds.Server)/api/v1/agent/jobs/$($job.id)/report" -Method POST -Body $repBody -ContentType "application/json" -Headers $headers | Out-Null
                        Write-Host "[FAIL] Upgrade job failed with code $exitCode" -ForegroundColor Red
                    }
                }
            }
        } catch {
            $errMsg = $_.Exception.Message
            $errCode = ""
            if ($_.Exception.Response) {
                try {
                    $stream = $_.Exception.Response.GetResponseStream()
                    $reader = New-Object System.IO.StreamReader($stream)
                    $respText = $reader.ReadToEnd()
                    if ($respText) {
                        $errJson = $respText | ConvertFrom-Json
                        if ($errJson.error -and $errJson.error.code) {
                            $errCode = $errJson.error.code
                        }
                    }
                } catch {}
            }

            if ($errCode -eq "EPHEMERAL_SESSION_LOST") {
                Write-Host "[WARNING] Cloud server ($($creds.Server)) is running in ephemeral-memory mode without a Supabase/PostgreSQL database, so pairing state reset across serverless instances. Pair again or configure Supabase env vars in Vercel." -ForegroundColor Yellow
            } elseif ($errCode -eq "TOKEN_REVOKED" -or $errMsg -match "401|Unauthorized|revoked") {
                Write-Host "[ERROR] Agent credentials revoked or rejected by server. Clearing local credentials and stopping." -ForegroundColor Red
                if (Test-Path $CredPath) { Remove-Item $CredPath -Force }
                break
            } else {
                Write-Host "[WARNING] Polling error: $errMsg" -ForegroundColor DarkGray
            }
        }

        Start-Sleep -Seconds 15
    }
    exit 0
}

# Default: Show help
Write-Host "Usage: .\UpdatePilot-Client.ps1 [-Pair <Code> -Server <Url>] [-Scan] [-Service] [-Status] [-Unpair]" -ForegroundColor Cyan
