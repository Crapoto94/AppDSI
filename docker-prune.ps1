# docker-prune.ps1
# Menage Docker distant : supprime UNIQUEMENT les images non utilisees
# (aucun conteneur associe), puis affiche l'espace disque avant / apres.
#
# Les identifiants SSH sont lus dans pulldocker.ini (format cle:valeur),
# comme pulldocker.ps1. Aucun conteneur, volume ni cache de build n'est touche.

[CmdletBinding()]
param(
    [string]$IniPath,
    # Par defaut on ne touche qu'aux images non utilisees. -IncludeBuildCache
    # supprime aussi le cache de build inutilise (reconstructible, sans risque).
    [switch]$IncludeBuildCache
)

$ErrorActionPreference = 'Stop'

$ScriptDir = if ($PSScriptRoot) {
    $PSScriptRoot
} elseif ($MyInvocation.MyCommand.Path) {
    Split-Path -Parent $MyInvocation.MyCommand.Path
} else {
    (Get-Location).Path
}

if ([string]::IsNullOrWhiteSpace($IniPath)) {
    $IniPath = Join-Path $ScriptDir 'pulldocker.ini'
}
if (-not (Test-Path -LiteralPath $IniPath)) {
    Write-Error "Fichier de configuration introuvable : $IniPath"
    exit 1
}

# --- Parsing du fichier ini (format cle:valeur) ---
$config = @{}
Get-Content -Path $IniPath -Encoding UTF8 | ForEach-Object {
    $line = $_.Trim()
    if ([string]::IsNullOrWhiteSpace($line) -or $line.StartsWith('#') -or $line.StartsWith(';')) { return }
    $idx = $line.IndexOf(':')
    if ($idx -lt 1) { return }
    $key = $line.Substring(0, $idx).Trim().ToLower()
    $value = $line.Substring($idx + 1).Trim()
    if ($key -notmatch '^cmd\d+$') { $config[$key] = $value }
}
if (-not $config.ContainsKey('port') -or [string]::IsNullOrWhiteSpace($config.port)) { $config.port = '22' }
foreach ($required in @('ip', 'login', 'password')) {
    if (-not $config.ContainsKey($required)) {
        Write-Error "Parametre manquant dans '$IniPath' : $required"
        exit 1
    }
}

# --- Localisation de plink.exe (PuTTY) ---
$plinkCmd = Get-Command plink.exe -ErrorAction SilentlyContinue
if ($plinkCmd) {
    $plinkPath = $plinkCmd.Path
} elseif (Test-Path 'C:\Program Files\PuTTY\plink.exe') {
    $plinkPath = 'C:\Program Files\PuTTY\plink.exe'
} else {
    Write-Error "plink.exe introuvable (PuTTY)."
    exit 1
}

Write-Host "=== Menage Docker distant sur $($config.ip):$($config.port) ===" -ForegroundColor Cyan
Write-Host "Utilisateur : $($config.login)"
Write-Host ""

# Script execute cote serveur (via bash -s, donc pas de probleme de quoting PowerShell).
$remoteScript = @'
ROOT=/var/lib/docker
human() { numfmt --to=iec --suffix=B "$1" 2>/dev/null || echo "$1B"; }
used()  { df --output=used -B1 "$ROOT" | tail -n1 | tr -d ' '; }

echo "=== ESPACE DISQUE AVANT ==="
df -h "$ROOT" | sed -n '1,2p'
docker system df
echo
BEFORE=$(used)

echo "=== SUPPRESSION DES IMAGES NON UTILISEES (docker image prune -a) ==="
PRUNE_OUT=$(docker image prune -a -f 2>&1)
echo "$PRUNE_OUT"

echo
echo "=== CACHE DE BUILD ==="
CACHE_OUT=$(__CACHE_PRUNE__ 2>&1)
echo "$CACHE_OUT"
CACHE_TOTAL=$(echo "$CACHE_OUT" | grep -E '^Total:' | tail -n1)

AFTER=$(used)

FREED=$((AFTER < BEFORE ? BEFORE - AFTER : 0))
echo
echo "=== ESPACE DISQUE APRES ==="
df -h "$ROOT" | sed -n '1,2p'
docker system df
echo
echo "=== RESULTAT ==="
echo "Espace libere sur /var/lib/docker : $(human "$FREED") (${FREED} octets)"
RECLAIMED=$(echo "$PRUNE_OUT" | grep -i 'Total reclaimed space' | tail -n1)
[ -n "$RECLAIMED" ] && echo "Images : $RECLAIMED"
[ -n "$CACHE_TOTAL" ] && echo "Cache de build : $CACHE_TOTAL"
'@

$cachePrune = if ($IncludeBuildCache) { 'docker builder prune -af' } else { 'echo "(cache de build conserve ; relancer avec -IncludeBuildCache pour le purger)"' }
$remoteScript = $remoteScript -replace '__CACHE_PRUNE__', $cachePrune
$remoteScript = $remoteScript -replace "`r", ""
$remoteScript | & $plinkPath -ssh -P $config.port -batch -pw $config.password "$($config.login)@$($config.ip)" "bash -s"
exit $LASTEXITCODE
