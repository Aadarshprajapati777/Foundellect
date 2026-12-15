# Run in the PowerShell session where Forge login succeeded.
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$nodeDir = Join-Path $root ".tools\node24\node_modules\node\bin"
$binDir = Join-Path $root ".tools\node_modules\.bin"
$forge = Join-Path $binDir "forge.cmd"
$oldPath = $env:Path

Push-Location (Join-Path $root "apps\forge-app")
try {
    if (!(Test-Path $forge) -or !(Test-Path (Join-Path $nodeDir "node.exe"))) {
        throw "Project-local Forge CLI or Node runtime not installed. See README.md."
    }
    $env:Path = "$nodeDir;$binDir;$oldPath"
    Write-Host "Using $forge"
    & $forge --version
    if ($LASTEXITCODE -ne 0) { throw "Could not start the project CLI." }

    & $forge whoami --non-interactive | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "This PowerShell session cannot access the Forge login." }
    Write-Host "Forge recognizes the signed-in account."

    $issues = @()
    $appId = $env:FORGE_APP_ID
    $registration = Join-Path $root ".tools\registration\manifest.yml"
    if (!$appId -and (Test-Path $registration)) {
        $issued = Select-String -Path $registration -Pattern 'ari:cloud:ecosystem::app/[0-9a-f-]{36}'
        if ($issued) { $appId = $issued.Matches[0].Value }
    }
    $registered = Select-String -Path manifest.yml -Pattern '^  id:\s+(ari:cloud:ecosystem::app/[0-9a-f-]+)\s*$'
    if ($registered) { $appId = $registered.Matches[0].Groups[1].Value }
    if ($appId -notmatch '^ari:cloud:ecosystem::app/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$') {
        $issues += "Set FORGE_APP_ID to the registered Foundellect app ARI. Check the developer console first."
    }
    $remote = $env:FOUNDELLECT_REMOTE -as [uri]
    if (!$remote -or !$remote.IsAbsoluteUri -or $remote.Scheme -ne 'https' -or
        $remote.UserInfo -or $remote.PathAndQuery -ne '/' -or $remote.Fragment) {
        $issues += "Set FOUNDELLECT_REMOTE to the HTTPS origin of the FastAPI service, not the Jira site."
    }
    if ($issues.Count) { throw ($issues -join [Environment]::NewLine) }

    $env:FORGE_APP_ID = $appId
    & $forge environments list --non-interactive
    if ($LASTEXITCODE -ne 0) { throw "Could not confirm the registered app's environments." }
    npm.cmd run preflight
    if ($LASTEXITCODE -ne 0) { throw "Preflight failed. Do not deploy." }
} finally {
    $env:Path = $oldPath
    Pop-Location
}
