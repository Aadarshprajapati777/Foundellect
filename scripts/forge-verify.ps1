# Read-only development checks. Never install, upgrade, or post to Jira.
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$oldPath = $env:Path
$oldRemote = $env:FOUNDELLECT_REMOTE
$forge = Join-Path $root ".tools\node_modules\.bin\forge.cmd"
$site = "geekaadarshdev.atlassian.net"

function Get-ForgeResult([string[]]$Arguments) {
    $output = & $forge @Arguments --json --non-interactive
    if ($LASTEXITCODE -ne 0) { throw "Forge failed: $($Arguments -join ' ')" }
    return (($output -join "`n") | ConvertFrom-Json)
}

Push-Location (Join-Path $root "apps\forge-app")
try {
    $env:Path = "$root\.tools\node24\node_modules\node\bin;$root\.tools\node_modules\.bin;$oldPath"
    if (!$env:FOUNDELLECT_REMOTE) {
        $setting = Select-String -Path (Join-Path $root ".env") -Pattern '^FOUNDELLECT_REMOTE=(https://[^\s]+)$'
        if ($setting) { $env:FOUNDELLECT_REMOTE = $setting.Matches[0].Groups[1].Value }
    }
    if (!$env:FOUNDELLECT_REMOTE) { throw "Missing development remote." }
    & $forge whoami --non-interactive | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "Run forge.cmd login in this terminal, then rerun this check." }

    $installations = Get-ForgeResult -Arguments @("install","list")
    $jira = @($installations | Where-Object {
        $_.environment -eq "development" -and $_.site -eq $site -and $_.product -eq "Jira"
    })
    if ($jira.Count -ne 1) { throw "Expected one development installation for Jira on $site." }
    $installation = $jira[0]
    Write-Host "Jira development installation: $($installation.id) / $($installation.status)"
    if ($installation.status -ne "Up-to-date") { throw "Installation needs review." }

    $v = Get-ForgeResult -Arguments @("version","details","-e","development","-v","$($installation.appVersion)")
    if ($v.environmentType -ne "DEVELOPMENT") { throw "Unexpected environment." }
    $expected = @("read:jira-work","write:jira-work","read:graph:issue:jira",
                  "read:graph:issue-status:jira","read:graph:pull-request:external")
    if (Compare-Object $expected $v.scopes) { throw "Deployed scopes differ from the reviewed set." }
    Write-Host "Reviewed scopes match. Deployment time: $($v.deploymentDateTime)"
    foreach ($group in $v.modules) {
        Write-Host "$($group.type): $($group.items.key -join ', ')"
    }
    Write-Host "Development logs (review locally; redact identifiers before sharing):"
    & $forge logs -e development --since 30m --limit 40 --non-interactive
    if ($LASTEXITCODE -ne 0) { throw "Could not retrieve development logs." }
} finally {
    $env:Path = $oldPath
    $env:FOUNDELLECT_REMOTE = $oldRemote
    Pop-Location
}
