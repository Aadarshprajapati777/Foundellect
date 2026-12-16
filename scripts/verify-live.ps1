# Guided verification only. All login and consent prompts stay on the user's desktop.
param([ValidateSet("Edge","Brave")][string]$Browser = "Edge")

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$oldPath = $env:Path
$oldRemote = $env:FOUNDELLECT_REMOTE
$forge = Join-Path $root ".tools\node_modules\.bin\forge.cmd"
Push-Location $root
try {
    $env:Path = "$root\.tools\node24\node_modules\node\bin;$root\.tools\node_modules\.bin;$oldPath"
    Write-Host "Foundellect | development only | geekaadarshdev.atlassian.net"
    Write-Host "No deployment. Review each FTEST change individually. Never share login tokens."
    & $forge whoami --non-interactive | Out-Null
    if ($LASTEXITCODE -ne 0) {
        if ((Read-Host "Forge CLI login needed for logs. Type LOGIN to sign in, or Enter to skip") -ceq "LOGIN") {
            & $forge login
        }
    }
    Write-Host "Sign in to Jira in the fresh $Browser window. Return here for each prompt."
    npm.cmd run verify:live --prefix apps/forge-app -- "--browser=$Browser"
    $result = $LASTEXITCODE
    if ($result -ne 0) { Write-Host "Some live checks remain pending. Do not repeat any uncertain write." }
    & $forge whoami --non-interactive | Out-Null
    if ($LASTEXITCODE -eq 0) {
        if (!$env:FOUNDELLECT_REMOTE) {
            $setting = Select-String -Path (Join-Path $root ".env") -Pattern '^FOUNDELLECT_REMOTE=(https://[^\s]+)$'
            if ($setting) { $env:FOUNDELLECT_REMOTE = $setting.Matches[0].Groups[1].Value }
        }
        Push-Location (Join-Path $root "apps\forge-app")
        try {
            $logs = @(& $forge logs -e development --since 30m --limit 40 --non-interactive)
            if ($LASTEXITCODE -eq 0) {
                foreach ($indicator in @('ERROR|Exception','401|403|forbidden','get-project-health','get-issue-context')) {
                    $count = @($logs | Where-Object { $_ -match $indicator }).Count
                    Write-Host "$indicator : $count matching log lines (not proof of success)"
                }
            }
        } finally { Pop-Location }
    }
} finally {
    $env:Path = $oldPath
    $env:FOUNDELLECT_REMOTE = $oldRemote
    Pop-Location
}
