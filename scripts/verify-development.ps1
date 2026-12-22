[CmdletBinding()]
param([switch]$Deploy, [switch]$Upgrade, [string]$Remote, [switch]$GraphLogs)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$oldApp = $env:FORGE_APP_ID
$oldRemote = $env:FOUNDELLECT_REMOTE
$requiredPaths = @('/approvals/history','/memory/decisions','/brief','/brief/chat/publish',
    '/workspace','/memory/facts','/memory/reviews','/memory/search','/memory/export')
function Test-FoundellectApi([string]$Origin) {
    $options = @{
        UseBasicParsing = $true
        TimeoutSec = 12
        MaximumRedirection = 0
        Headers = @{'ngrok-skip-browser-warning'='true'}
    }
    $schema = Invoke-RestMethod -Uri "$Origin/openapi.json" @options
    if ($schema.info.title -ne 'Foundellect') { throw 'Unexpected application at API address.' }
    foreach ($path in $requiredPaths) {
        if ($schema.paths.PSObject.Properties.Name -notcontains "/api/v1$path") {
            throw "Missing $path. Restart the Foundellect backend with the updated code."
        }
    }
    try {
        $null = Invoke-WebRequest -Uri "$Origin/api/v1/workspace" @options
        throw 'Workspace unexpectedly accepted an unsigned request.'
    } catch {
        $response = $_.Exception.Response
        if ([int]$response.StatusCode -ne 401) { throw }
        if ($response.Headers -is [System.Net.WebHeaderCollection]) {
            if (!$response.Headers['X-Request-ID']) { throw }
        } elseif (!$response.Headers.Contains('X-Request-ID')) { throw }
    }
    Write-Host "Foundellect routes and unsigned request rejection checked at $Origin"
}

Push-Location (Join-Path $root 'apps\forge-app')
try {
    $cfg = @{}
    foreach ($line in Get-Content -LiteralPath (Join-Path $root '.env')) {
        if ($line -match '^\s*(FORGE_APP_ID|FORGE_ENVIRONMENT_ID)\s*=\s*(.*)$') {
            $cfg[$Matches[1]] = $Matches[2].Trim().Trim('"').Trim("'")
        }
    }
    $app = '0e98065d-f63b-4564-892e-a7603ed6bcff'
    $dev = '76a648eb-875d-448f-b990-9bb2b724fce5'
    $prefix = 'ari:cloud:ecosystem::environment/'
    if ($cfg.FORGE_APP_ID -ne "ari:cloud:ecosystem::app/$app" -or
        $cfg.FORGE_ENVIRONMENT_ID -notin @("$prefix$dev","$prefix$app/$dev")) {
        throw 'Expected the registered Foundellect development app and environment in .env.'
    }
    if ($GraphLogs -and ($Deploy -or $Upgrade)) { throw 'Run -GraphLogs separately from deployment.' }
    if (!$GraphLogs) { Test-FoundellectApi 'http://127.0.0.1:8010' }
    if (!$Remote) {
        $hint = 'Start ngrok http http://127.0.0.1:8010 --inspect=false in another terminal.'
        try { $agent = Invoke-RestMethod 'http://127.0.0.1:4040/api/tunnels' -TimeoutSec 3 }
        catch { throw $hint }
        $urls = @($agent.tunnels | Where-Object {
            $_.public_url -like 'https://*' -and $_.config.inspect -eq $false -and
            $_.config.addr -match '^http://(127\.0\.0\.1|localhost):8010/?$'
        } | ForEach-Object { $_.public_url })
        if ($urls.Count -ne 1) { throw $hint }
        $Remote = $urls[0]
    }
    if ($Remote -notmatch '^https://[a-zA-Z0-9.-]+/?$') { throw 'Supply an HTTPS origin without credentials or paths.' }
    $env:FOUNDELLECT_REMOTE = $Remote.TrimEnd('/')
    $env:FORGE_APP_ID = $cfg.FORGE_APP_ID
    if ($GraphLogs) {
        $lines = forge.cmd logs --environment development --since 24h --limit 50 --non-interactive
        if ($LASTEXITCODE) { throw 'Could not read development logs.' }
        $matchesFound = $lines | Select-String -SimpleMatch 'teamwork-graph'
        if (!$matchesFound) { Write-Host 'Open a Jira issue in Foundellect and retry to generate fresh Graph logs.' }
        $matchesFound | ForEach-Object { $_.Line }
        return
    }
    Test-FoundellectApi $env:FOUNDELLECT_REMOTE
    npm.cmd run preflight
    if ($LASTEXITCODE) { throw 'Forge preflight failed.' }
    if ($Deploy) {
        forge.cmd deploy --environment development --non-interactive
        if ($LASTEXITCODE) { throw 'Development deployment failed.' }
    }
    if ($Upgrade) {
        forge.cmd install --upgrade --environment development --site one-atlas-zpek.atlassian.net --product jira
        if ($LASTEXITCODE) { throw 'Development installation upgrade failed.' }
    }
} finally {
    $env:FORGE_APP_ID = $oldApp
    $env:FOUNDELLECT_REMOTE = $oldRemote
    Pop-Location
}
