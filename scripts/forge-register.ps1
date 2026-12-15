# One-time interactive registration. No deployment or installation.
[CmdletBinding(SupportsShouldProcess)]
param()

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$nodeDir = Join-Path $root ".tools\node24\node_modules\node\bin"
$binDir = Join-Path $root ".tools\node_modules\.bin"
$forge = Join-Path $binDir "forge.cmd"
$registration = Join-Path $root ".tools\registration"
$source = Join-Path $root "apps\forge-app\manifest.yml"
$oldPath = $env:Path

if (!(Test-Path $forge) -or !(Test-Path (Join-Path $nodeDir "node.exe"))) {
    throw "Project-local Forge CLI or Node runtime not installed."
}
if ($env:FORGE_APP_ID -or (Select-String -Path $source -Pattern '^  id:\s+.*ari:cloud:ecosystem::app/')) {
    throw "An app ID is already configured. Use scripts\forge-check.ps1 instead."
}
if (Test-Path $registration) {
    throw "A registration was already attempted. Check the developer console and .tools\registration\manifest.yml before proceeding."
}
if (!$PSCmdlet.ShouldProcess("Foundellect", "Register a new Forge app with Atlassian")) { return }

Push-Location $root
try {
    $env:Path = "$nodeDir;$binDir;$oldPath"
    & $forge whoami
    if ($LASTEXITCODE -ne 0) {
        Write-Host "Sign in using the Forge CLI prompt. Do not paste a token into chat."
        & $forge login
        if ($LASTEXITCODE -ne 0) { throw "Login failed. No registration attempted." }
        & $forge whoami
        if ($LASTEXITCODE -ne 0) { throw "Forge could not confirm the login. No registration attempted." }
    }

    # Forge writes the issued ARI into the current manifest. Keep that write
    # separate from the deployable manifest, which already requires the ARI.
    New-Item -ItemType Directory -Path $registration | Out-Null
    Set-Location $registration
    Set-Content -Path manifest.yml -Encoding ascii -Value "app:`n  runtime:`n    name: nodejs24.x"
    & $forge register Foundellect
    if ($LASTEXITCODE -ne 0) {
        throw "Registration was not confirmed. Check the developer console before retrying."
    }
    $match = Select-String -Path manifest.yml -Pattern 'ari:cloud:ecosystem::app/[0-9a-f-]{36}'
    if (!$match) { throw "Check the issued app ID in the developer console. Do not register again." }
    $env:FORGE_APP_ID = $match.Matches[0].Value
    Write-Host "Registered $env:FORGE_APP_ID"
    & $forge environments list
    if ($LASTEXITCODE -ne 0) { throw "App registered. Could not list environments. Do not register again." }
} finally {
    $env:Path = $oldPath
    Pop-Location
}
