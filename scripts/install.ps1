<#
.SYNOPSIS
One-line installer for the Read Aloud local Kokoro TTS server on Windows (000077).

.DESCRIPTION
Installs uv if missing, installs tts-server as a uv tool, registers it to start
automatically at login without a console window, starts it now, and checks status.

.EXAMPLE
irm https://raw.githubusercontent.com/umutakin-dev/read-aloud/main/scripts/install.ps1 | iex

.EXAMPLE
.\scripts\install.ps1 -AllLanguages
.\scripts\install.ps1 -Cpu
.\scripts\install.ps1 -Uninstall
#>
[CmdletBinding()]
param(
    [switch]$AllLanguages,
    [switch]$Cpu,
    [switch]$NoService,
    [switch]$Uninstall,
    [string]$Source = "",
    [string]$LogFile = ""
)

$ErrorActionPreference = "Stop"

if ($LogFile) {
    $logDir = Split-Path -Parent $LogFile
    if ($logDir) { New-Item -ItemType Directory -Force -Path $logDir | Out-Null }
    Start-Transcript -Path $LogFile -Force | Out-Null
}

$DefaultSource = "git+https://github.com/umutakin-dev/read-aloud#subdirectory=server"
if (-not $Source) {
    $Source = if ($env:READ_ALOUD_SERVER_SOURCE) { $env:READ_ALOUD_SERVER_SOURCE } else { $DefaultSource }
}
if (-not $AllLanguages -and $env:READ_ALOUD_ALL_LANGUAGES -eq "1") { $AllLanguages = $true }
if (-not $Cpu -and $env:READ_ALOUD_CPU -eq "1") { $Cpu = $true }
if (-not $NoService -and $env:READ_ALOUD_NO_SERVICE -eq "1") { $NoService = $true }
if (-not $Uninstall -and $env:READ_ALOUD_UNINSTALL -eq "1") { $Uninstall = $true }

$WaitSeconds = 15
if ($env:READ_ALOUD_WAIT_SECONDS -match '^\d+$') {
    $WaitSeconds = [int]$env:READ_ALOUD_WAIT_SECONDS
}

function Add-PathIfMissing {
    param([string]$Dir)
    if (-not $Dir) { return }
    $sep = [System.IO.Path]::PathSeparator
    $parts = $env:PATH -split [regex]::Escape($sep)
    if ($parts -notcontains $Dir) {
        $env:PATH = "$Dir$sep$env:PATH"
    }
}

$UserLocalBin = Join-Path $env:USERPROFILE ".local\bin"
$UserCargoBin = Join-Path $env:USERPROFILE ".cargo\bin"
Add-PathIfMissing $UserLocalBin
Add-PathIfMissing $UserCargoBin

function Find-Executable {
    param([string]$Name)
    $cmd = Get-Command $Name -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($cmd) { return $cmd.Source }
    foreach ($dir in @($UserLocalBin, $UserCargoBin)) {
        foreach ($ext in @(".exe", ".cmd", ".bat", "")) {
            $candidate = Join-Path $dir ($Name + $ext)
            if (Test-Path $candidate) { return $candidate }
        }
    }
    return $null
}

function Ensure-Uv {
    $uv = Find-Executable "uv"
    if ($uv) { return $uv }

    Write-Host "Installing uv (Python package and tool manager)..."
    if ($env:READ_ALOUD_UV_INSTALL_CMD) {
        Invoke-Expression $env:READ_ALOUD_UV_INSTALL_CMD
    } else {
        Invoke-RestMethod "https://astral.sh/uv/install.ps1" | Invoke-Expression
    }

    Add-PathIfMissing $UserLocalBin
    Add-PathIfMissing $UserCargoBin

    $uv = Find-Executable "uv"
    if (-not $uv) {
        throw "uv was installed but could not be found on PATH. Open a new PowerShell window and re-run."
    }
    return $uv
}

if ($Uninstall) {
    $serverBin = Find-Executable "read-aloud-server"
    if ($serverBin) {
        Write-Host "Removing login service..."
        & $serverBin uninstall-service
    }
    $uvBin = Find-Executable "uv"
    if ($uvBin) {
        Write-Host "Uninstalling tts-server..."
        & $uvBin tool uninstall tts-server
    } else {
        Write-Host "uv not found; nothing to uninstall."
    }
    Write-Host "Read Aloud local server removed."
    if ($LogFile) { try { Stop-Transcript | Out-Null } catch {} }
    return
}

$uvBin = Ensure-Uv

$pkgSpec = $Source
if ($AllLanguages) {
    if ($Source -match '^(git\+|https?://)') {
        $pkgSpec = "tts-server[all-languages] @ $Source"
    } else {
        $pkgSpec = "${Source}[all-languages]"
    }
}

Write-Host "Installing Read Aloud local Kokoro server..."
$uvArgs = @("tool", "install", "--upgrade", "--force")
if ($Cpu) {
    $uvArgs += @("--no-sources-package", "torch", "--torch-backend", "cpu")
}
$uvArgs += $pkgSpec

& $uvBin @uvArgs
if ($LASTEXITCODE -ne 0) {
    throw "uv tool install failed with exit code $LASTEXITCODE"
}

$serverBin = Find-Executable "read-aloud-server"
if (-not $serverBin) {
    throw "read-aloud-server was not found on PATH after installation. Ensure $UserLocalBin is on PATH, then run: read-aloud-server install-service"
}

if ($NoService) {
    Write-Host ""
    Write-Host "Installed read-aloud-server at $serverBin."
    Write-Host "Run it manually with: read-aloud-server"
    Write-Host "Or register it at login with: read-aloud-server install-service"
    if ($LogFile) { try { Stop-Transcript | Out-Null } catch {} }
    return
}

Write-Host "Registering and starting the login service..."
& $serverBin install-service
if ($LASTEXITCODE -ne 0) {
    throw "read-aloud-server install-service failed with exit code $LASTEXITCODE"
}

if ($WaitSeconds -gt 0) {
    for ($i = 0; $i -lt $WaitSeconds; $i++) {
        & $serverBin status *> $null
        if ($LASTEXITCODE -eq 0) { break }
        Start-Sleep -Seconds 1
    }
}

Write-Host ""
& $serverBin status
Write-Host ""
Write-Host "Done! Read Aloud in your browser will pick up the local Kokoro server automatically."
Write-Host "The first sentence loads the Kokoro voice model once (takes a few seconds)."
Write-Host "To remove later, run: read-aloud-server uninstall-service; uv tool uninstall tts-server"
if ($LogFile) { try { Stop-Transcript | Out-Null } catch {} }
return
