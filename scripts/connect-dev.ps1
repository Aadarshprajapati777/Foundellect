$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Push-Location $root
$oldPath = $env:Path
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
    $ErrorActionPreference = 'Continue'
    forge.cmd whoami --non-interactive *> $null
    $needsLogin = $LASTEXITCODE -ne 0
    $ErrorActionPreference = 'Stop'
    if ($needsLogin) {
        forge.cmd login
        if ($LASTEXITCODE) { throw 'Forge sign-in incomplete' }
    }
    Write-Host 'Forge login ready. Return to Devin. No deployment performed.'
} finally {
    $env:Path = $oldPath
    Pop-Location
}
