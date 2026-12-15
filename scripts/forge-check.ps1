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

    $localConfig = Join-Path $root ".env"
    if (!$env:FOUNDELLECT_REMOTE -and (Test-Path $localConfig)) {
        $setting = Select-String -Path $localConfig -Pattern '^FOUNDELLECT_REMOTE=(https://[^\s]+)$'
        if ($setting) { $env:FOUNDELLECT_REMOTE = $setting.Matches[0].Groups[1].Value }
    }
    $remote = $env:FOUNDELLECT_REMOTE -as [uri]
    if (!$remote -or !$remote.IsAbsoluteUri -or $remote.Scheme -ne 'https' -or
        $remote.UserInfo -or $remote.PathAndQuery -ne '/' -or $remote.Fragment -or
        $remote.IsLoopback -or $remote.Host -match '\.(invalid|atlassian\.net)$') {
        throw "Set FOUNDELLECT_REMOTE to the public HTTPS origin of the FastAPI service, not the Jira site."
    }
    $probe = $remote.GetLeftPart([UriPartial]::Authority) + "/api/v1/approvals"
    $status = & curl.exe --silent --show-error --max-time 12 --output NUL --write-out '%{http_code}' --request POST $probe
    if ($LASTEXITCODE -ne 0 -or $status -ne "401") {
        throw "The public approvals endpoint must reject an unsigned POST with HTTP 401. Check the remote before deployment."
    }
    Write-Host "The HTTPS remote is reachable and rejects unsigned requests."

    & $forge environments list --non-interactive
    if ($LASTEXITCODE -ne 0) { throw "Could not confirm the registered app's environments." }
    npm.cmd run preflight
    if ($LASTEXITCODE -ne 0) { throw "Preflight failed. Do not deploy." }
} finally {
    $env:Path = $oldPath
    Pop-Location
}
