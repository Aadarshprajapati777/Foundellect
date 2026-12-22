param([switch]$ReleaseReview)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Push-Location $root
$oldPath = $env:Path
$oldRemote = $env:FOUNDELLECT_REMOTE
try {
    $env:Path = "$root\.tools\node24\node_modules\node\bin;$root\.tools\node_modules\.bin;$oldPath"
    git check-ignore -q .env
    if ($LASTEXITCODE -ne 0 -or !(Test-Path .env)) { throw 'Expected an ignored development .env' }
    if (!(Select-String -Quiet -Path .env -Pattern '^CEREBRAS_API_KEY=.+')) {
        $secret = Read-Host 'Cerebras API key (saved in ignored .env; Enter skips)' -AsSecureString
        if ($secret.Length) {
            $key = [Net.NetworkCredential]::new('', $secret).Password
            if ($key -notmatch '^csk-[a-zA-Z0-9._-]{16,252}$') { throw 'Invalid Cerebras key format' }
            [IO.File]::AppendAllText((Resolve-Path .env).Path, "`r`nCEREBRAS_API_KEY=$key`r`n")
            Remove-Variable key
        }
    }
    if ($ReleaseReview) {
        $setting = Select-String -Path .env -Pattern '^FOUNDELLECT_REMOTE=(https://[a-zA-Z0-9.-]+/?)$'
        if (@($setting).Count -ne 1) {
            throw 'Use scripts\verify-development.ps1 -Deploy for local ngrok discovery.'
        }
        $env:FOUNDELLECT_REMOTE = $setting.Matches[0].Groups[1].Value
        while ((Get-CimInstance Win32_OperatingSystem).FreeVirtualMemory -lt 1572864) {
            if ((Read-Host 'Low virtual memory. Close unused apps, then Enter to retry or Q to quit') -eq 'Q') { return }
        }
    }
    $ErrorActionPreference = 'Continue'
    forge.cmd whoami --non-interactive *> $null
    $needsLogin = $LASTEXITCODE -ne 0
    $ErrorActionPreference = 'Stop'
    if ($needsLogin) {
        forge.cmd login
        if ($LASTEXITCODE) { throw 'Forge sign-in incomplete' }
    }
    if (!$ReleaseReview) {
        Write-Host 'Forge login ready. Return to Devin. No deployment performed.'
        return
    }
    & "$PSScriptRoot\forge-check.ps1"
    & "$PSScriptRoot\forge-verify.ps1"
    if ((Read-Host 'Run forge deploy -e development for Foundellect? Type DEPLOY to confirm, Enter to skip') -ne 'DEPLOY') {
        return
    }
    Push-Location "$root\apps\forge-app"
    try {
        forge.cmd deploy -e development
        if ($LASTEXITCODE) { throw 'Development deployment not confirmed.' }
    } finally {
        Pop-Location
    }
    & "$PSScriptRoot\forge-verify.ps1"
} finally {
    $env:FOUNDELLECT_REMOTE = $oldRemote
    $env:Path = $oldPath
    Pop-Location
}
