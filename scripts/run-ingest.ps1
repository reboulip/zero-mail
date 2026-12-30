# Lance scripts/ingest.mjs dans un shell qui autorise l'exécution de programmes.
# Ils compensent seulement un PATH réduit, pas une interdiction de politique d'exécution.
# La base par défaut est celle de la racine d'installation ; un --db explicite
# passé après reste prioritaire (ingest.mjs retient la dernière occurrence).
# Usage : & "<racine>\scripts\run-ingest.ps1" --list-requests
#         & "<racine>\scripts\run-ingest.ps1" --request ID --input "<racine>\export-ID.json"
$ErrorActionPreference = "Stop"

$Root = Split-Path -Parent $PSScriptRoot
$Ingest = Join-Path $Root "scripts\ingest.mjs"
$DefaultDb = Join-Path $Root "zero-mail.db"

function Get-Node {
    $candidates = @()
    $command = Get-Command node.exe -ErrorAction SilentlyContinue
    if ($command) { $candidates += $command.Source }
    if ($env:ProgramFiles) { $candidates += Join-Path $env:ProgramFiles "nodejs\node.exe" }
    if (${env:ProgramFiles(x86)}) { $candidates += Join-Path ${env:ProgramFiles(x86)} "nodejs\node.exe" }
    if ($env:LOCALAPPDATA) {
        $candidates += Join-Path $env:LOCALAPPDATA "Programs\nodejs\node.exe"
        $candidates += Join-Path $env:LOCALAPPDATA "Microsoft\WinGet\Links\node.exe"
    }
    foreach ($candidate in $candidates) {
        if (-not $candidate -or -not (Test-Path $candidate)) { continue }
        $raw = & $candidate --version 2>$null
        if ($LASTEXITCODE -ne 0 -or -not $raw) { continue }
        $number = "$raw".Trim().TrimStart("v")
        try {
            $parsed = [version]$number
            if ($parsed -ge [version]"22.23.3") {
                return @{ Path = $candidate; Version = $parsed }
            }
        } catch {
        }
    }
    return $null
}

$node = Get-Node
if (-not $node) {
    throw "Node.js >= 22.23.3 est introuvable. Réinstallez zero-mail avec son bootstrap PowerShell, qui installe Node via winget."
}
if (-not (Test-Path $Ingest)) {
    throw "Script d'ingestion introuvable : $Ingest. Vérifiez la racine d'installation."
}

& $node.Path $Ingest --db $DefaultDb @args
exit $LASTEXITCODE
