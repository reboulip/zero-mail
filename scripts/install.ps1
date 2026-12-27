param(
    [string]$Version = "",
    [string]$Repository = "reboulip/zero-mail",
    [string]$InstallDir = (Join-Path $env:APPDATA "zero-mail"),
    [string]$VibeHome = $(if ($env:VIBE_HOME) { $env:VIBE_HOME } else { Join-Path $HOME ".vibe" }),
    [string]$PackageDir = "",
    [string]$StartMenuDir = (Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs\zero-mail"),
    [switch]$SkipNodeInstall
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"

function Get-Node {
    $candidates = @()
    $command = Get-Command node.exe -ErrorAction SilentlyContinue
    if ($command) { $candidates += $command.Source }
    if ($env:ProgramFiles) { $candidates += Join-Path $env:ProgramFiles "nodejs\node.exe" }
    if (${env:ProgramFiles(x86)}) { $candidates += Join-Path ${env:ProgramFiles(x86)} "nodejs\node.exe" }
    if ($env:LOCALAPPDATA) { $candidates += Join-Path $env:LOCALAPPDATA "Programs\nodejs\node.exe" }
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

function Install-Node {
    if ($SkipNodeInstall) {
        throw "Node.js >= 22.23.3 est requis. Installez-le puis relancez le bootstrap."
    }
    $winget = Get-Command winget.exe -ErrorAction SilentlyContinue
    if (-not $winget) {
        throw "Node.js >= 22.23.3 et winget sont requis pour l’installation automatique."
    }
    $current = Get-Command node.exe -ErrorAction SilentlyContinue
    $operation = if ($current) { "upgrade" } else { "install" }
    & $winget.Source $operation --id OpenJS.NodeJS.LTS --exact --accept-package-agreements --accept-source-agreements --disable-interactivity
    if ($LASTEXITCODE -ne 0) { throw "L’installation de Node.js a échoué." }
    $env:Path = [Environment]::GetEnvironmentVariable("Path", "Machine") + ";" + [Environment]::GetEnvironmentVariable("Path", "User")
}

function Stop-ExistingZeroMail {
    param([string]$TargetDir)
    $identity = Join-Path $TargetDir "server.process"
    $launcher = Join-Path $TargetDir "launcher\ZeroMailLauncher.exe"
    if (Test-Path $identity) {
        if (-not (Test-Path $launcher)) { throw "Le launcher existant est introuvable ; arrêtez zero-mail avant la mise à jour." }
        & $launcher --stop
        if ($LASTEXITCODE -ne 0) { throw "Arrêtez zero-mail avant de relancer la mise à jour." }
        return
    }
    try {
        $response = Invoke-WebRequest -Uri "http://127.0.0.1:4319/api/health" -TimeoutSec 2 -UseBasicParsing
        if ($response.StatusCode -eq 200) {
            throw "zero-mail est déjà lancé hors du launcher. Arrêtez-le avant la mise à jour."
        }
    } catch [Net.WebException] {
    }
}

function New-LauncherShortcut {
    param([string]$TargetDir, [string]$Directory)
    $launcher = Join-Path $TargetDir "launcher\ZeroMailLauncher.exe"
    if (-not (Test-Path $launcher)) { return }
    New-Item -ItemType Directory -Path $Directory -Force | Out-Null
    $shell = New-Object -ComObject WScript.Shell
    $shortcut = $shell.CreateShortcut((Join-Path $Directory "zero-mail.lnk"))
    $shortcut.TargetPath = $launcher
    $shortcut.WorkingDirectory = Split-Path $launcher
    $shortcut.IconLocation = "$launcher,0"
    $shortcut.Description = "Ouvrir zero-mail dans le navigateur local"
    $shortcut.Save()
}

if ($Repository -notmatch "^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$") {
    throw "Dépôt GitHub invalide."
}
if ($Version -and $Version -notmatch "^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-alpha)?$") {
    throw "Le tag doit être au format vX.Y.Z ou vX.Y.Z-alpha."
}
if (-not $PackageDir -and -not $Version) {
    throw "Spécifiez -Version vX.Y.Z, vX.Y.Z-alpha ou -PackageDir."
}

$node = Get-Node
if (-not $node) {
    Install-Node
    $node = Get-Node
}
if (-not $node) {
    throw "Node.js >= 22.23.3 est introuvable après l’installation. Ouvrez un nouveau terminal puis relancez."
}

$temp = $null
try {
    if ($PackageDir) {
        $package = (Resolve-Path $PackageDir).Path
    } else {
        [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
        $temp = Join-Path ([IO.Path]::GetTempPath()) ("zero-mail-" + [guid]::NewGuid().ToString("N"))
        $package = Join-Path $temp "package"
        New-Item -ItemType Directory -Path $package -Force | Out-Null
        $base = "https://github.com/$Repository/releases/download/$Version"
        $archive = Join-Path $temp "zero-mail-win-x64.zip"
        $checksum = Join-Path $temp "zero-mail-win-x64.zip.sha256"
        Invoke-WebRequest -Uri "$base/zero-mail-win-x64.zip" -OutFile $archive
        Invoke-WebRequest -Uri "$base/zero-mail-win-x64.zip.sha256" -OutFile $checksum
        $expected = (Get-Content -Raw -Path $checksum).Trim().Split(" ")[0].ToLowerInvariant()
        if ($expected -notmatch "^[0-9a-f]{64}$") { throw "Empreinte SHA-256 invalide." }
        $actual = (Get-FileHash -Algorithm SHA256 -Path $archive).Hash.ToLowerInvariant()
        if ($actual -ne $expected) { throw "L’empreinte de l’archive ne correspond pas à la release." }
        Expand-Archive -Path $archive -DestinationPath $package
    }
    if (Test-Path $InstallDir) { Stop-ExistingZeroMail -TargetDir $InstallDir }
    & $node.Path (Join-Path $package "scripts\install.mjs") --source $package --target $InstallDir --vibe-home $VibeHome
    if ($LASTEXITCODE -ne 0) { throw "L’installation de zero-mail a échoué." }
    New-LauncherShortcut -TargetDir $InstallDir -Directory $StartMenuDir
} finally {
    if ($temp -and (Test-Path $temp)) { Remove-Item -Recurse -Force $temp }
}
