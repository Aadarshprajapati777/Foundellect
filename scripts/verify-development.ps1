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
    foreach ($path in $requiredPaths) {
        $method = if ($path -eq '/brief/chat/publish') { 'Post' } else { 'Get' }
        for ($attempt = 1; $attempt -le 3; $attempt++) {
            try {
                $null = Invoke-WebRequest -Uri "$Origin/api/v1$path" -Method $method @options
                throw "Unexpected unsigned response for $path."
            } catch {
                $response = $_.Exception.Response
                if ([int]$response.StatusCode -ne 401) {
                    $detail = "$($_.ErrorDetails.Message) $($_.Exception.Message)"
                    if ($Origin -notlike 'https://*' -or $detail -notmatch 'ERR_NGROK_3004') { throw }
                    if ($attempt -eq 3) {
                        throw "ERR_NGROK_3004 on $method $Origin/api/v1$path after 3 attempts. Check that the tunnel forwards to http://127.0.0.1:8010 with --inspect=false."
                    }
                    Write-Warning "ngrok returned ERR_NGROK_3004 for $path. Retrying with a fresh connection."
                    $options.DisableKeepAlive = $true
                    Start-Sleep -Seconds $attempt
                    continue
                }
                if ($response.Headers -is [System.Net.WebHeaderCollection]) {
                    if (!$response.Headers['X-Request-ID']) { throw }
                } elseif (!$response.Headers.Contains('X-Request-ID')) { throw }
                break
            }
        }
    }
    Write-Host "Foundellect routes and unsigned request rejection checked at $Origin"
}

Push-Location (Join-Path $root 'apps\forge-app')
try {
    $cfg = @{}
    foreach ($line in Get-Content -LiteralPath (Join-Path $root '.env')) {
        if ($line -match '^\s*(FORGE_APP_ID|FORGE_ENVIRONMENT_ID|FOUNDELLECT_REMOTE)\s*=\s*(.*)$') {
            $cfg[$Matches[1]] = $Matches[2].Trim().Trim('"').Trim("'")
        }
    }
    $app = '0e98065d-f63b-4564-892e-a7603ed6bcff'
    $dev = '76a648eb-875d-448f-b990-9bb2b724fce5'
    $site = 'one-atlas-zpek.atlassian.net'
    $manifestId = Select-String -LiteralPath 'manifest.yml' -Pattern '^  id:\s+(ari:cloud:ecosystem::app/\S+)\s*$'
    if (@($manifestId).Count -ne 1 -or $manifestId.Matches[0].Groups[1].Value -ne "ari:cloud:ecosystem::app/$app") {
        throw "The Forge manifest must target Foundellect app $app for $site."
    }
    $retiredHost = 'greg-detached-deceptively.ngrok-free.dev'
    if (!$Remote -and $cfg.FOUNDELLECT_REMOTE -notlike "https://$retiredHost*") {
        $Remote = $cfg.FOUNDELLECT_REMOTE
    }
    $prefix = 'ari:cloud:ecosystem::environment/'
    if ($cfg.FORGE_APP_ID -ne "ari:cloud:ecosystem::app/$app" -or
        $cfg.FORGE_ENVIRONMENT_ID -notin @("$prefix$dev","$prefix$app/$dev")) {
        throw "Expected app $app and development environment $dev in .env for $site."
    }
    if ($GraphLogs -and ($Deploy -or $Upgrade)) { throw 'Run -GraphLogs separately from deployment.' }
    if (!$GraphLogs) { Test-FoundellectApi 'http://127.0.0.1:8010' }
    if (!$Remote) {
        $hint = 'Start ngrok http http://127.0.0.1:8010 --inspect=false in another terminal.'
        try { $agent = Invoke-RestMethod 'http://127.0.0.1:4040/api/tunnels' -TimeoutSec 3 -UseBasicParsing }
        catch { throw $hint }
        $urls = @($agent.tunnels | Where-Object {
            $_.public_url -like 'https://*' -and $_.config.inspect -eq $false -and
            $_.config.addr -match '^http://(127\.0\.0\.1|localhost):8010/?$'
        } | ForEach-Object { $_.public_url })
        if ($urls.Count -ne 1) { throw "Expected one HTTPS tunnel to port 8010 with inspection disabled. $hint" }
        $Remote = $urls[0]
        Write-Host "Using local ngrok tunnel $Remote"
    }
    if ($Remote -notmatch '^https://[a-zA-Z0-9.-]+/?$') { throw 'Supply an HTTPS origin without credentials or paths.' }
    if (([uri]$Remote).Host.TrimEnd('.') -eq $retiredHost) { throw 'This ngrok domain belongs to another account. Use the current local tunnel.' }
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
    if ($Deploy) {
        # Deploy runs its own lint and can prompt for developer approval.
        npm.cmd run preflight:build
        if ($LASTEXITCODE) { throw 'Forge tests, build or account verification failed.' }
        Write-Host "Review any Forge approval prompts for development on $site. Remote: $env:FOUNDELLECT_REMOTE"
        forge.cmd deploy --environment development
        if ($LASTEXITCODE) { throw 'Development deployment failed.' }
    } else {
        npm.cmd run preflight
        if ($LASTEXITCODE) { throw 'Forge preflight failed.' }
    }
    if ($Upgrade) {
        forge.cmd install --upgrade --environment development --site $site --product jira
        if ($LASTEXITCODE) { throw 'Development installation upgrade failed.' }
    }
} finally {
    $env:FORGE_APP_ID = $oldApp
    $env:FOUNDELLECT_REMOTE = $oldRemote
    Pop-Location
}
