#requires -Version 5.1

<#
.SYNOPSIS
  Installs the opencode-office plugin for OpenCode from this repository.

.DESCRIPTION
  Copies the plugin files from the repository containing this script into the
  OpenCode plugins directory. Works offline: no network access and no
  "npm install" are required.

  Default destinations (Windows):
    Plugin: %USERPROFILE%\.config\opencode\plugins\opencode-office
    Skill:  %USERPROFILE%\.config\opencode\skills\opencode-office\SKILL.md

  Existing files in the destination that are not managed by this installer are
  left untouched. OpenCode is never restarted or stopped by this script.

  Ownership guard: before writing to or removing from a destination that
  already exists and is not empty, the script checks that it looks like an
  opencode-office install. The plugin directory must contain a package.json
  with "name": "opencode-office" (or a package.json plus a src/index.js that
  mentions opencode-office). The skills directory must be empty, or contain a
  SKILL.md with "name: opencode-office" frontmatter or "OpenCode Office" text.
  Foreign non-empty destinations are refused with no writes or deletes unless
  -Force is passed.

.PARAMETER WithSkill
  Install the plugin and also copy SKILL.md into the skills directory.

.PARAMETER SkillOnly
  Install only SKILL.md into the skills directory; do not touch the plugin
  directory.

.PARAMETER Uninstall
  Remove the managed plugin entries (and the plugin directory when nothing
  else remains in it) and remove SKILL.md from the skills directory.

.PARAMETER Force
  Override the ownership guard and write to (or uninstall from) a non-empty
  destination that does not look like an opencode-office install. Use with
  care: managed entries in that directory will be overwritten or removed.

.PARAMETER PluginDir
  Override the plugin destination directory.

.PARAMETER SkillsDir
  Override the skill destination directory.

.EXAMPLE
  .\install.ps1

.EXAMPLE
  .\install.ps1 -WithSkill

.EXAMPLE
  .\install.ps1 -SkillOnly

.EXAMPLE
  .\install.ps1 -Uninstall

.EXAMPLE
  .\install.ps1 -PluginDir D:\work\my-plugin-folder -Force
#>
[CmdletBinding()]
param(
    [switch]$WithSkill,
    [switch]$SkillOnly,
    [switch]$Uninstall,
    [switch]$Force,
    [string]$PluginDir,
    [string]$SkillsDir
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"

$script:RepoRoot = $PSScriptRoot
if (-not $script:RepoRoot) {
    $script:RepoRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
}

$script:UserHome = [Environment]::GetEnvironmentVariable("USERPROFILE")
if ([string]::IsNullOrWhiteSpace($script:UserHome)) {
    $script:UserHome = $HOME
}
$script:CurrentLocation = (Get-Location).Path

# Entries owned by this installer. Only these are copied or removed.
$script:ManagedEntries = @(
    "package.json",
    "README.md",
    "SKILL.md",
    "LICENSE",
    "src",
    "bin",
    "public",
    "scripts",
    "tests"
)

# Minimum contents required for a normal plugin install.
$script:RequiredFiles = @("package.json")
$script:RequiredDirs = @("src", "public", "scripts", "bin")

$script:DefaultPort = 43117

function Write-Ok {
    param([string]$Message)
    Write-Host "[ok]   $Message"
}

function Write-Skip {
    param([string]$Message)
    Write-Host "[skip] $Message"
}

function Write-Info {
    param([string]$Message)
    Write-Host "[info] $Message"
}

function Write-Warn {
    param([string]$Message)
    Write-Host "[warn] $Message"
}

function Stop-WithError {
    param([string]$Message, [int]$Code = 1)
    Write-Host "ERROR: $Message"
    exit $Code
}

function Resolve-UserPath {
    param([Parameter(Mandatory = $true)][string]$Path)
    $value = $Path
    if ($value -eq "~") {
        $value = $script:UserHome
    } elseif ($value.StartsWith("~/") -or $value.StartsWith("~\")) {
        $value = Join-Path $script:UserHome $value.Substring(2)
    }
    if (-not [System.IO.Path]::IsPathRooted($value)) {
        $value = Join-Path $script:CurrentLocation $value
    }
    return [System.IO.Path]::GetFullPath($value)
}

function Test-SamePath {
    param([Parameter(Mandatory = $true)][string]$PathA, [Parameter(Mandatory = $true)][string]$PathB)
    $sep = [System.IO.Path]::DirectorySeparatorChar
    $altSep = [System.IO.Path]::AltDirectorySeparatorChar
    $fullA = [System.IO.Path]::GetFullPath($PathA).TrimEnd($sep, $altSep)
    $fullB = [System.IO.Path]::GetFullPath($PathB).TrimEnd($sep, $altSep)
    return [string]::Equals($fullA, $fullB, [System.StringComparison]::OrdinalIgnoreCase)
}

function Test-DirectoryEmpty {
    param([Parameter(Mandatory = $true)][string]$Path)
    if (-not (Test-Path -LiteralPath $Path -PathType Container)) {
        return $false
    }
    try {
        $remaining = @(Get-ChildItem -LiteralPath $Path -Force -ErrorAction Stop)
    } catch {
        # An unreadable directory is treated as non-empty (not ours).
        return $false
    }
    return ($remaining.Count -eq 0)
}

# ---------------------------------------------------------------------------
# Ownership checks (read-only; used before any write or delete)
# ---------------------------------------------------------------------------

function Read-TextFileOrNull {
    param([Parameter(Mandatory = $true)][string]$Path)
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) {
        return $null
    }
    try {
        return (Get-Content -LiteralPath $Path -Raw -ErrorAction Stop)
    } catch {
        return $null
    }
}

# True when package.json declares "name": "opencode-office" (JSON parse, with a
# regex fallback for files that are not strict JSON).
function Test-PluginPackageName {
    param([Parameter(Mandatory = $true)][string]$Path)
    $text = Read-TextFileOrNull -Path $Path
    if ($null -eq $text) {
        return $false
    }
    try {
        $parsed = ConvertFrom-Json -InputObject $text -ErrorAction Stop
        if ($null -eq $parsed) {
            return $false
        }
        $nameProperty = $parsed.PSObject.Properties["name"]
        return ($null -ne $nameProperty -and $nameProperty.Value -eq "opencode-office")
    } catch {
        return [regex]::IsMatch($text, '"name"\s*:\s*"opencode-office"')
    }
}

function Test-PluginSourceMarker {
    param([Parameter(Mandatory = $true)][string]$Path)
    $text = Read-TextFileOrNull -Path $Path
    if ($null -eq $text) {
        return $false
    }
    return $text.Contains("opencode-office")
}

# Returns Absent | Empty | Owned | Foreign | NotDirectory.
function Get-PluginDirState {
    param([Parameter(Mandatory = $true)][string]$Path)
    if (-not (Test-Path -LiteralPath $Path)) {
        return "Absent"
    }
    if (-not (Test-Path -LiteralPath $Path -PathType Container)) {
        return "NotDirectory"
    }
    if (Test-DirectoryEmpty -Path $Path) {
        return "Empty"
    }
    $packageJson = Join-Path $Path "package.json"
    $hasPackageJson = Test-Path -LiteralPath $packageJson -PathType Leaf
    if ($hasPackageJson -and (Test-PluginPackageName -Path $packageJson)) {
        return "Owned"
    }
    $indexJs = Join-Path (Join-Path $Path "src") "index.js"
    if ($hasPackageJson -and (Test-PluginSourceMarker -Path $indexJs)) {
        return "Owned"
    }
    return "Foreign"
}

# True when SKILL.md carries the "name: opencode-office" frontmatter line or
# mentions "OpenCode Office".
function Test-SkillFileOwned {
    param([Parameter(Mandatory = $true)][string]$Path)
    $text = Read-TextFileOrNull -Path $Path
    if ($null -eq $text) {
        return $false
    }
    if ([regex]::IsMatch($text, "(?m)^[ \t]*name:[ \t]*opencode-office[ \t]*\r?$")) {
        return $true
    }
    return $text.Contains("OpenCode Office")
}

# Returns Absent | Empty | Owned | ForeignSkillFile | ForeignDirectory | NotDirectory.
function Get-SkillDirState {
    param([Parameter(Mandatory = $true)][string]$Path)
    if (-not (Test-Path -LiteralPath $Path)) {
        return "Absent"
    }
    if (-not (Test-Path -LiteralPath $Path -PathType Container)) {
        return "NotDirectory"
    }
    if (Test-DirectoryEmpty -Path $Path) {
        return "Empty"
    }
    $skillFile = Join-Path $Path "SKILL.md"
    if (Test-Path -LiteralPath $skillFile) {
        if (Test-SkillFileOwned -Path $skillFile) {
            return "Owned"
        }
        return "ForeignSkillFile"
    }
    return "ForeignDirectory"
}

# Refuses (exit 1) to install into or uninstall from a non-empty directory that
# does not look like an opencode-office plugin install, unless -Force is given.
function Assert-PluginDestinationAllowed {
    param(
        [Parameter(Mandatory = $true)][string]$Path,
        [Parameter(Mandatory = $true)][bool]$Force,
        [Parameter(Mandatory = $true)][ValidateSet("install", "uninstall")][string]$Mode
    )
    $state = Get-PluginDirState -Path $Path
    if ($state -eq "Absent" -or $state -eq "Empty" -or $state -eq "Owned") {
        return
    }
    if ($state -eq "NotDirectory") {
        Stop-WithError "Plugin destination exists but is not a directory: '$Path'."
    }
    $reason = 'the directory is not empty and does not look like an opencode-office plugin install (expected package.json with "name": "opencode-office", or src/index.js mentioning opencode-office alongside package.json)'
    if ($Force) {
        if ($Mode -eq "uninstall") {
            Write-Warn "Force: uninstalling from '$Path' even though $reason."
        } else {
            Write-Warn "Force: installing into '$Path' even though $reason."
        }
        return
    }
    if ($Mode -eq "uninstall") {
        Stop-WithError "Refusing to uninstall from '$Path': $reason. Nothing was removed. Choose a different -PluginDir, remove it manually, or pass -Force to override."
    }
    Stop-WithError "Refusing to install into '$Path': $reason. Choose a different -PluginDir (or an empty directory) or pass -Force to overwrite anyway."
}

# Refuses (exit 1) to install into or uninstall from a skills directory that is
# not empty and does not look like an opencode-office skill, unless -Force.
function Assert-SkillDestinationAllowed {
    param(
        [Parameter(Mandatory = $true)][string]$Path,
        [Parameter(Mandatory = $true)][bool]$Force,
        [Parameter(Mandatory = $true)][ValidateSet("install", "uninstall")][string]$Mode
    )
    $state = Get-SkillDirState -Path $Path
    if ($state -eq "Absent" -or $state -eq "Empty" -or $state -eq "Owned") {
        return
    }
    if ($state -eq "NotDirectory") {
        Stop-WithError "Skills destination exists but is not a directory: '$Path'."
    }
    $skillFile = Join-Path $Path "SKILL.md"
    if ($state -eq "ForeignSkillFile") {
        $reason = "'$skillFile' exists but does not look like the opencode-office skill (expected 'name: opencode-office' frontmatter or 'OpenCode Office' text)"
        if ($Force) {
            if ($Mode -eq "uninstall") {
                Write-Warn "Force: removing '$skillFile' even though it does not look like the opencode-office skill."
            } else {
                Write-Warn "Force: installing into '$skillFile' even though it does not look like the opencode-office skill."
            }
            return
        }
        if ($Mode -eq "uninstall") {
            Stop-WithError "Refusing to uninstall the skill from '$Path': $reason. Nothing was removed. Choose a different -SkillsDir, remove it manually, or pass -Force to override."
        }
        Stop-WithError "Refusing to install the skill into '$Path': $reason. Choose a different -SkillsDir or pass -Force to overwrite anyway."
    }
    # ForeignDirectory: non-empty and no SKILL.md.
    $reason = "the directory is not empty and contains no SKILL.md"
    if ($Force) {
        if ($Mode -eq "uninstall") {
            Write-Warn "Force: uninstalling the skill from '$Path' even though $reason."
        } else {
            Write-Warn "Force: installing the skill into '$Path' even though $reason."
        }
        return
    }
    if ($Mode -eq "uninstall") {
        Stop-WithError "Refusing to uninstall the skill from '$Path': $reason. Nothing was removed. Choose a different -SkillsDir, remove it manually, or pass -Force to override."
    }
    Stop-WithError "Refusing to install the skill into '$Path': $reason. Choose a different -SkillsDir or pass -Force to overwrite anyway."
}

# ---------------------------------------------------------------------------
# Install / uninstall operations (callers run the guards first)
# ---------------------------------------------------------------------------

# Replaces one managed entry inside DestinationRoot. Unrelated entries in
# DestinationRoot are never touched. Returns $true when the entry was copied.
function Copy-ManagedEntry {
    param(
        [Parameter(Mandatory = $true)][string]$SourceRoot,
        [Parameter(Mandatory = $true)][string]$DestinationRoot,
        [Parameter(Mandatory = $true)][string]$Name
    )
    $source = Join-Path $SourceRoot $Name
    if (-not (Test-Path -LiteralPath $source)) {
        return $false
    }
    $destination = Join-Path $DestinationRoot $Name
    if (Test-Path -LiteralPath $destination) {
        Remove-Item -LiteralPath $destination -Recurse -Force
    }
    Copy-Item -LiteralPath $source -Destination $destination -Recurse -Force
    return $true
}

function Install-SkillFile {
    param(
        [Parameter(Mandatory = $true)][string]$SourceRoot,
        [Parameter(Mandatory = $true)][string]$DestinationDir
    )
    $source = Join-Path $SourceRoot "SKILL.md"
    if (-not (Test-Path -LiteralPath $source -PathType Leaf)) {
        Stop-WithError "SKILL.md was not found at '$source'. Cannot install the skill."
    }
    $destination = Join-Path $DestinationDir "SKILL.md"
    if (Test-SamePath -PathA $source -PathB $destination) {
        Stop-WithError "Refusing to install SKILL.md onto the repository source itself: '$destination'. Choose a different -SkillsDir."
    }
    if (Test-Path -LiteralPath $DestinationDir) {
        if (-not (Test-Path -LiteralPath $DestinationDir -PathType Container)) {
            Stop-WithError "Skills destination exists but is not a directory: '$DestinationDir'."
        }
    } else {
        New-Item -ItemType Directory -Path $DestinationDir -Force | Out-Null
    }
    if (Test-Path -LiteralPath $destination) {
        Remove-Item -LiteralPath $destination -Recurse -Force
    }
    Copy-Item -LiteralPath $source -Destination $destination -Force
    Write-Ok "Installed skill $destination"
}

function Write-NextSteps {
    param([string]$Mode = "plugin")
    $port = [string]$script:DefaultPort
    $envPort = [Environment]::GetEnvironmentVariable("OPENCODE_OFFICE_PORT")
    if (-not [string]::IsNullOrWhiteSpace($envPort)) {
        $port = $envPort.Trim()
    }
    $baseUrl = "http://127.0.0.1:$port"
    $logPath = Join-Path ([System.IO.Path]::GetTempPath()) "opencode-office-floating.log"

    Write-Host "Done. Next steps:"
    if ($Mode -eq "skill") {
        Write-Host "  1. Restart or reload OpenCode so it picks up the skill."
        Write-Host "  2. Use the opencode-office skill from your OpenCode sessions."
        return
    }
    Write-Host "  1. Restart or reload OpenCode so it picks up the plugin."
    Write-Host "  2. Open the dashboard: $baseUrl/  (default port 43117; override with env OPENCODE_OFFICE_PORT)"
    Write-Host "  3. Click the floating-window button (Windows + Chrome/Edge only), or open $baseUrl/mini in a browser."
    Write-Host "  4. Floating-window logs: $logPath  (%TEMP%\opencode-office-floating.log)"
    Write-Host "  5. Optional checks: run 'npm test' in the repo or plugin directory (requires Node.js >= 20)."
    Write-Host "  Note: no network access or 'npm install' is required; the plugin runs inside OpenCode (Bun)."
}

function Invoke-Uninstall {
    Write-Host "opencode-office uninstaller"
    Write-Host "  Plugin dir: $PluginDir"
    Write-Host "  Skill dir:  $SkillsDir"
    Write-Host ""

    # Safety guards: run every check before removing anything.
    if (Test-SamePath -PathA $PluginDir -PathB $script:RepoRoot) {
        Stop-WithError "Refusing to uninstall from the repository checkout itself: '$PluginDir'. Pass a different -PluginDir."
    }
    $skillFile = Join-Path $SkillsDir "SKILL.md"
    $repoSkill = Join-Path $script:RepoRoot "SKILL.md"
    if (Test-SamePath -PathA $skillFile -PathB $repoSkill) {
        Stop-WithError "Refusing to remove the repository's own SKILL.md: '$skillFile'. Pass a different -SkillsDir."
    }
    Assert-PluginDestinationAllowed -Path $PluginDir -Force ([bool]$Force) -Mode "uninstall"
    Assert-SkillDestinationAllowed -Path $SkillsDir -Force ([bool]$Force) -Mode "uninstall"

    $removedCount = 0

    if (Test-Path -LiteralPath $PluginDir -PathType Container) {
        foreach ($entry in $script:ManagedEntries) {
            $target = Join-Path $PluginDir $entry
            if (Test-Path -LiteralPath $target) {
                Remove-Item -LiteralPath $target -Recurse -Force
                Write-Ok "Removed $target"
                $removedCount++
            }
        }
        if (Test-DirectoryEmpty -Path $PluginDir) {
            Remove-Item -LiteralPath $PluginDir -Force
            Write-Ok "Removed empty plugin directory $PluginDir"
            $removedCount++
        } else {
            Write-Info "Kept $PluginDir (it still contains files not managed by this installer)"
        }
    } else {
        Write-Info "Plugin directory not found (nothing to remove): $PluginDir"
    }

    if (Test-Path -LiteralPath $skillFile) {
        Remove-Item -LiteralPath $skillFile -Recurse -Force
        Write-Ok "Removed $skillFile"
        $removedCount++
    } else {
        Write-Info "Skill file not found (nothing to remove): $skillFile"
    }

    if (Test-Path -LiteralPath $SkillsDir -PathType Container) {
        if (Test-DirectoryEmpty -Path $SkillsDir) {
            Remove-Item -LiteralPath $SkillsDir -Force
            Write-Ok "Removed empty skill directory $SkillsDir"
            $removedCount++
        } else {
            Write-Info "Kept $SkillsDir (it still contains other files)"
        }
    }

    Write-Host ""
    if ($removedCount -eq 0) {
        Write-Host "Nothing was installed for opencode-office; nothing to remove."
    } else {
        Write-Host "Uninstall complete. Restart or reload OpenCode to apply the change."
    }
    Write-Host "Other plugins and skills were not touched."
}

# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------

if ($Uninstall -and ($WithSkill -or $SkillOnly)) {
    Write-Host "ERROR: -Uninstall cannot be combined with -WithSkill or -SkillOnly."
    Write-Host "Usage: .\install.ps1 [-WithSkill | -SkillOnly | -Uninstall] [-Force] [-PluginDir DIR] [-SkillsDir DIR]"
    exit 2
}
if ($SkillOnly -and $WithSkill) {
    Write-Host "ERROR: -SkillOnly cannot be combined with -WithSkill."
    Write-Host "Usage: .\install.ps1 [-WithSkill | -SkillOnly | -Uninstall] [-Force] [-PluginDir DIR] [-SkillsDir DIR]"
    exit 2
}

$configRoot = Join-Path $script:UserHome ".config\opencode"
if ([string]::IsNullOrWhiteSpace($PluginDir)) {
    $PluginDir = Join-Path $configRoot "plugins\opencode-office"
} else {
    $PluginDir = Resolve-UserPath -Path $PluginDir
}
if ([string]::IsNullOrWhiteSpace($SkillsDir)) {
    $SkillsDir = Join-Path $configRoot "skills\opencode-office"
} else {
    $SkillsDir = Resolve-UserPath -Path $SkillsDir
}

try {
    if ($Uninstall) {
        Invoke-Uninstall
        exit 0
    }

    if ($SkillOnly) {
        $skillSource = Join-Path $script:RepoRoot "SKILL.md"
        if (-not (Test-Path -LiteralPath $skillSource -PathType Leaf)) {
            Stop-WithError "SKILL.md was not found in '$($script:RepoRoot)'. Cannot install the skill."
        }
        # Ownership guard: only the skills destination is touched in -SkillOnly.
        Assert-SkillDestinationAllowed -Path $SkillsDir -Force ([bool]$Force) -Mode "install"
        Write-Host "opencode-office skill installer"
        Write-Host "  Source:    $($script:RepoRoot)"
        Write-Host "  Skill dir: $SkillsDir"
        Write-Host ""
        Install-SkillFile -SourceRoot $script:RepoRoot -DestinationDir $SkillsDir
        Write-Host ""
        Write-NextSteps -Mode "skill"
        exit 0
    }

    # Normal plugin install: validate the repository checkout first.
    $missing = @()
    foreach ($file in $script:RequiredFiles) {
        if (-not (Test-Path -LiteralPath (Join-Path $script:RepoRoot $file) -PathType Leaf)) {
            $missing += $file
        }
    }
    foreach ($dir in $script:RequiredDirs) {
        if (-not (Test-Path -LiteralPath (Join-Path $script:RepoRoot $dir) -PathType Container)) {
            $missing += $dir
        }
    }
    if ($missing.Count -gt 0) {
        Stop-WithError ("Repository is incomplete at '{0}'. Missing required item(s): {1}. Run this script from a full clone of the repository." -f $script:RepoRoot, ($missing -join ", "))
    }

    if ($WithSkill) {
        $skillSource = Join-Path $script:RepoRoot "SKILL.md"
        if (-not (Test-Path -LiteralPath $skillSource -PathType Leaf)) {
            Stop-WithError "SKILL.md was not found in '$($script:RepoRoot)'. Cannot install the skill requested with -WithSkill."
        }
    }

    if (Test-SamePath -PathA $PluginDir -PathB $script:RepoRoot) {
        Stop-WithError "Refusing to use the repository checkout itself as the plugin destination: '$PluginDir'. Pass a different -PluginDir."
    }
    if ($WithSkill) {
        $skillDestFile = Join-Path $SkillsDir "SKILL.md"
        $skillSourceFile = Join-Path $script:RepoRoot "SKILL.md"
        if (Test-SamePath -PathA $skillDestFile -PathB $skillSourceFile) {
            Stop-WithError "Refusing to install SKILL.md onto the repository source itself: '$skillDestFile'. Choose a different -SkillsDir."
        }
    }

    # Ownership guards: refuse foreign non-empty destinations before writing
    # anything. -WithSkill checks both; a plain install only touches the plugin.
    Assert-PluginDestinationAllowed -Path $PluginDir -Force ([bool]$Force) -Mode "install"
    if ($WithSkill) {
        Assert-SkillDestinationAllowed -Path $SkillsDir -Force ([bool]$Force) -Mode "install"
    }

    Write-Host "opencode-office installer"
    Write-Host "  Source:     $($script:RepoRoot)"
    Write-Host "  Plugin dir: $PluginDir"
    if ($WithSkill) {
        Write-Host "  Skill dir:  $SkillsDir"
    }
    Write-Host ""

    if (Test-Path -LiteralPath $PluginDir) {
        if (-not (Test-Path -LiteralPath $PluginDir -PathType Container)) {
            Stop-WithError "Plugin destination exists but is not a directory: '$PluginDir'."
        }
    } else {
        New-Item -ItemType Directory -Path $PluginDir -Force | Out-Null
    }

    foreach ($entry in $script:ManagedEntries) {
        $copied = Copy-ManagedEntry -SourceRoot $script:RepoRoot -DestinationRoot $PluginDir -Name $entry
        if ($copied) {
            Write-Ok "Installed plugin entry $entry -> $(Join-Path $PluginDir $entry)"
        } else {
            Write-Skip "$entry (not present in this repository checkout)"
        }
    }

    if ($WithSkill) {
        Install-SkillFile -SourceRoot $script:RepoRoot -DestinationDir $SkillsDir
    }

    Write-Host ""
    Write-NextSteps -Mode "plugin"
    exit 0
} catch {
    Write-Host "ERROR: $($_.Exception.Message)"
    exit 1
}
