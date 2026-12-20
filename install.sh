#!/usr/bin/env bash
# Installer for the opencode-office plugin for OpenCode (macOS / Linux).
# Works offline: no network access and no "npm install" are required.
# Run "./install.sh --help" for usage. Windows users: see install.ps1.
#
# Ownership guard: before writing to or removing from a destination that
# already exists and is not empty, the script checks that it looks like an
# opencode-office install. Foreign non-empty destinations are refused with no
# writes or deletes unless --force is passed.
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"

# Entries owned by this installer. Only these are copied or removed.
MANAGED_ENTRIES=(package.json README.md SKILL.md LICENSE src bin public scripts tests)
# Minimum contents required for a normal plugin install.
REQUIRED_FILES=(package.json)
REQUIRED_DIRS=(src public scripts bin)
DEFAULT_PORT=43117

# Default destinations follow XDG_CONFIG_HOME, falling back to ~/.config.
CONFIG_ROOT="${XDG_CONFIG_HOME:-$HOME/.config}"
while [ "${#CONFIG_ROOT}" -gt 1 ] && [ "${CONFIG_ROOT%/}" != "$CONFIG_ROOT" ]; do
  CONFIG_ROOT="${CONFIG_ROOT%/}"
done
if [ "$CONFIG_ROOT" = "/" ]; then
  CONFIG_ROOT=""
fi
DEFAULT_PLUGIN_DIR="$CONFIG_ROOT/opencode/plugins/opencode-office"
DEFAULT_SKILLS_DIR="$CONFIG_ROOT/opencode/skills/opencode-office"

WITH_SKILL=0
SKILL_ONLY=0
UNINSTALL=0
FORCE=0
PLUGIN_DIR=""
SKILLS_DIR=""

info() { printf '[info] %s\n' "$*"; }
ok() { printf '[ok]   %s\n' "$*"; }
skip() { printf '[skip] %s\n' "$*"; }
warn() { printf '[warn] %s\n' "$*"; }

fail() {
  printf 'ERROR: %s\n' "$*" >&2
  exit 1
}

usage() {
  cat <<EOF
Usage: ./install.sh [--with-skill] [--skill-only] [--uninstall] [--force]
                   [--plugin-dir DIR] [--skills-dir DIR] [-h|--help]

Install the opencode-office plugin for OpenCode from this repository.
Works offline: no network access and no "npm install" are required.
Existing files in the destination that are not managed by this installer are
left untouched. OpenCode is never restarted or stopped by this script.

Ownership guard: a destination that already exists and is not empty is only
modified when it looks like an opencode-office install (plugin: package.json
with "name": "opencode-office", or package.json plus a src/index.js mentioning
opencode-office; skill: SKILL.md with "name: opencode-office" frontmatter or
"OpenCode Office" text). Foreign destinations are refused unless --force is
passed. Uninstall applies the same guards before removing anything.

Options:
  --with-skill        Install the plugin and also install SKILL.md into the skills directory
  --skill-only        Install only SKILL.md (does not touch the plugin directory)
  --uninstall         Remove managed plugin entries and the installed SKILL.md
  --force             Override the ownership guard for a non-empty foreign destination
                      (managed entries there will be overwritten or removed)
  --plugin-dir DIR    Plugin destination directory (default: $DEFAULT_PLUGIN_DIR)
  --skills-dir DIR    Skill destination directory (default: $DEFAULT_SKILLS_DIR)
  -h, --help          Show this help and exit

Environment:
  XDG_CONFIG_HOME       Base config directory for the defaults (default: \$HOME/.config)
  OPENCODE_OFFICE_PORT  Dashboard port at runtime (default: 43117)

Examples:
  ./install.sh
  ./install.sh --with-skill
  ./install.sh --plugin-dir "\$HOME/my-plugins/opencode-office"
  ./install.sh --plugin-dir "\$HOME/my-plugins/opencode-office" --force
  ./install.sh --uninstall
EOF
}

usage_error() {
  printf 'ERROR: %s\n\n' "$*" >&2
  usage >&2
  exit 2
}

# Expands a leading "~" and converts a relative path to an absolute path.
# The directory does not need to exist yet.
to_abs_path() {
  local p="$1"
  case "$p" in
    "~") p="$HOME" ;;
    "~/"*) p="$HOME/${p#\~/}" ;;
  esac
  case "$p" in
    /*) ;;
    *) p="$PWD/$p" ;;
  esac
  # Strip trailing slashes, but keep a lone "/".
  while [ "${#p}" -gt 1 ] && [ "${p%/}" != "$p" ]; do
    p="${p%/}"
  done
  printf '%s\n' "$p"
}

# Resolves symlinks in the parent directory of a path for comparison purposes.
resolve_for_compare() {
  local p="$1" dir base
  dir="$(dirname -- "$p")"
  base="$(basename -- "$p")"
  if [ -d "$dir" ]; then
    printf '%s/%s\n' "$(cd -- "$dir" && pwd -P)" "$base"
  else
    printf '%s\n' "$p"
  fi
}

same_path() {
  if [ "$1" = "$2" ]; then
    return 0
  fi
  [ "$(resolve_for_compare "$1")" = "$(resolve_for_compare "$2")" ]
}

# True when the directory exists and has no entries (including hidden files).
# Unreadable directories are treated as non-empty.
is_dir_empty() {
  if [ ! -d "$1" ] || [ ! -r "$1" ] || [ ! -x "$1" ]; then
    return 1
  fi
  [ -z "$(ls -A -- "$1" 2>/dev/null)" ]
}

check_repo() {
  local missing=() item
  for item in "${REQUIRED_FILES[@]}"; do
    if [ ! -f "$SCRIPT_DIR/$item" ]; then
      missing+=("$item")
    fi
  done
  for item in "${REQUIRED_DIRS[@]}"; do
    if [ ! -d "$SCRIPT_DIR/$item" ]; then
      missing+=("$item")
    fi
  done
  if [ "${#missing[@]}" -gt 0 ]; then
    fail "Repository is incomplete at '$SCRIPT_DIR'. Missing required item(s): ${missing[*]}. Run this script from a full clone of the repository."
  fi
}

check_skill_source() {
  if [ ! -f "$SCRIPT_DIR/SKILL.md" ]; then
    fail "SKILL.md was not found in '$SCRIPT_DIR'. Cannot install the skill."
  fi
}

# ---------------------------------------------------------------------------
# Ownership checks (read-only; used before any write or delete)
# ---------------------------------------------------------------------------

# Prints the ownership state of a plugin destination directory:
#   absent | empty | owned | foreign | notdir
plugin_dir_state() {
  local dir="$1" pkg index
  if [ ! -e "$dir" ] && [ ! -L "$dir" ]; then
    printf 'absent\n'
    return 0
  fi
  if [ ! -d "$dir" ]; then
    printf 'notdir\n'
    return 0
  fi
  if is_dir_empty "$dir"; then
    printf 'empty\n'
    return 0
  fi
  pkg="$dir/package.json"
  index="$dir/src/index.js"
  if [ -f "$pkg" ] && grep -Eq '"name"[[:space:]]*:[[:space:]]*"opencode-office"' "$pkg" 2>/dev/null; then
    printf 'owned\n'
    return 0
  fi
  if [ -f "$pkg" ] && [ -f "$index" ] && grep -Fq 'opencode-office' "$index" 2>/dev/null; then
    printf 'owned\n'
    return 0
  fi
  printf 'foreign\n'
}

# Returns 0 when the file looks like the opencode-office skill: it has a
# "name: opencode-office" line (frontmatter) or mentions "OpenCode Office".
skill_file_is_ours() {
  local file="$1"
  if [ ! -f "$file" ]; then
    return 1
  fi
  if grep -Eq '^[[:space:]]*name:[[:space:]]*opencode-office[[:space:]]*$' "$file" 2>/dev/null; then
    return 0
  fi
  if grep -Fq 'OpenCode Office' "$file" 2>/dev/null; then
    return 0
  fi
  return 1
}

# Prints the ownership state of a skills destination directory:
#   absent | empty | owned | foreign-skill | foreign-dir | notdir
skill_dir_state() {
  local dir="$1" skill_file
  if [ ! -e "$dir" ] && [ ! -L "$dir" ]; then
    printf 'absent\n'
    return 0
  fi
  if [ ! -d "$dir" ]; then
    printf 'notdir\n'
    return 0
  fi
  if is_dir_empty "$dir"; then
    printf 'empty\n'
    return 0
  fi
  skill_file="$dir/SKILL.md"
  if [ -e "$skill_file" ] || [ -L "$skill_file" ]; then
    if skill_file_is_ours "$skill_file"; then
      printf 'owned\n'
    else
      printf 'foreign-skill\n'
    fi
    return 0
  fi
  printf 'foreign-dir\n'
}

# Refuses (exit 1) to install into or uninstall from a non-empty directory that
# does not look like an opencode-office plugin install, unless --force is set.
guard_plugin_destination() {
  local mode="$1" path="$PLUGIN_DIR" state reason
  state="$(plugin_dir_state "$path")"
  case "$state" in
    absent|empty|owned)
      return 0
      ;;
    notdir)
      fail "Plugin destination exists but is not a directory: $path"
      ;;
    foreign)
      reason="the directory is not empty and does not look like an opencode-office plugin install (expected package.json with \"name\": \"opencode-office\", or src/index.js mentioning opencode-office alongside package.json)"
      if [ "$FORCE" -eq 1 ]; then
        if [ "$mode" = "uninstall" ]; then
          warn "--force: uninstalling from '$path' even though $reason."
        else
          warn "--force: installing into '$path' even though $reason."
        fi
        return 0
      fi
      if [ "$mode" = "uninstall" ]; then
        fail "Refusing to uninstall from '$path': $reason. Nothing was removed. Choose a different --plugin-dir, remove it manually, or pass --force to override."
      fi
      fail "Refusing to install into '$path': $reason. Choose a different --plugin-dir (or an empty directory) or pass --force to overwrite anyway."
      ;;
  esac
}

# Refuses (exit 1) to install into or uninstall from a skills directory that is
# not empty and does not look like an opencode-office skill, unless --force.
guard_skill_destination() {
  local mode="$1" path="$SKILLS_DIR" state skill_file reason
  state="$(skill_dir_state "$path")"
  skill_file="$path/SKILL.md"
  case "$state" in
    absent|empty|owned)
      return 0
      ;;
    notdir)
      fail "Skills destination exists but is not a directory: $path"
      ;;
    foreign-skill)
      reason="'$skill_file' exists but does not look like the opencode-office skill (expected 'name: opencode-office' frontmatter or 'OpenCode Office' text)"
      if [ "$FORCE" -eq 1 ]; then
        if [ "$mode" = "uninstall" ]; then
          warn "--force: removing '$skill_file' even though it does not look like the opencode-office skill."
        else
          warn "--force: installing into '$skill_file' even though it does not look like the opencode-office skill."
        fi
        return 0
      fi
      if [ "$mode" = "uninstall" ]; then
        fail "Refusing to uninstall the skill from '$path': $reason. Nothing was removed. Choose a different --skills-dir, remove it manually, or pass --force to override."
      fi
      fail "Refusing to install the skill into '$path': $reason. Choose a different --skills-dir or pass --force to overwrite anyway."
      ;;
    foreign-dir)
      reason="the directory is not empty and contains no SKILL.md"
      if [ "$FORCE" -eq 1 ]; then
        if [ "$mode" = "uninstall" ]; then
          warn "--force: uninstalling the skill from '$path' even though $reason."
        else
          warn "--force: installing the skill into '$path' even though $reason."
        fi
        return 0
      fi
      if [ "$mode" = "uninstall" ]; then
        fail "Refusing to uninstall the skill from '$path': $reason. Nothing was removed. Choose a different --skills-dir, remove it manually, or pass --force to override."
      fi
      fail "Refusing to install the skill into '$path': $reason. Choose a different --skills-dir or pass --force to overwrite anyway."
      ;;
  esac
}

# ---------------------------------------------------------------------------
# Install / uninstall operations (callers run the guards first)
# ---------------------------------------------------------------------------

# Copies one managed entry into the destination, replacing any previous copy
# of that entry. Unrelated entries in the destination are never touched.
install_plugin() {
  local entry src dst
  if [ -e "$PLUGIN_DIR" ] && [ ! -d "$PLUGIN_DIR" ]; then
    fail "Plugin destination exists but is not a directory: $PLUGIN_DIR"
  fi
  if same_path "$PLUGIN_DIR" "$SCRIPT_DIR"; then
    fail "Refusing to use the repository checkout itself as the plugin destination: $PLUGIN_DIR. Pass a different --plugin-dir."
  fi
  mkdir -p -- "$PLUGIN_DIR"
  for entry in "${MANAGED_ENTRIES[@]}"; do
    src="$SCRIPT_DIR/$entry"
    dst="$PLUGIN_DIR/$entry"
    if [ ! -e "$src" ] && [ ! -L "$src" ]; then
      skip "$entry (not present in this repository checkout)"
      continue
    fi
    if [ -e "$dst" ] || [ -L "$dst" ]; then
      rm -rf -- "$dst"
    fi
    cp -R -- "$src" "$dst"
    ok "Installed plugin entry $entry -> $dst"
  done
}

install_skill() {
  local src="$SCRIPT_DIR/SKILL.md"
  local dst="$SKILLS_DIR/SKILL.md"
  if [ ! -f "$src" ]; then
    fail "SKILL.md was not found at '$src'. Cannot install the skill."
  fi
  if [ -e "$SKILLS_DIR" ] && [ ! -d "$SKILLS_DIR" ]; then
    fail "Skills destination exists but is not a directory: $SKILLS_DIR"
  fi
  if same_path "$src" "$dst"; then
    fail "Refusing to install SKILL.md onto the repository source itself: $dst. Choose a different --skills-dir."
  fi
  mkdir -p -- "$SKILLS_DIR"
  if [ -e "$dst" ] || [ -L "$dst" ]; then
    rm -rf -- "$dst"
  fi
  cp -- "$src" "$dst"
  ok "Installed skill $dst"
}

do_uninstall() {
  local removed_count=0 entry target skill_file plugin_link=0

  printf 'opencode-office uninstaller\n'
  printf '  Plugin dir: %s\n' "$PLUGIN_DIR"
  printf '  Skill dir:  %s\n' "$SKILLS_DIR"
  printf '\n'

  # Safety guards: run every check before removing anything.
  if same_path "$PLUGIN_DIR" "$SCRIPT_DIR"; then
    fail "Refusing to uninstall from the repository checkout itself: $PLUGIN_DIR. Pass a different --plugin-dir."
  fi
  skill_file="$SKILLS_DIR/SKILL.md"
  if same_path "$skill_file" "$SCRIPT_DIR/SKILL.md"; then
    fail "Refusing to remove the repository's own SKILL.md: $skill_file. Pass a different --skills-dir."
  fi
  if [ -L "$PLUGIN_DIR" ] && [ -d "$PLUGIN_DIR" ]; then
    # Never delete through a symlinked plugin directory; leave it untouched.
    plugin_link=1
  else
    guard_plugin_destination uninstall
  fi
  guard_skill_destination uninstall

  if [ "$plugin_link" -eq 1 ]; then
    warn "Plugin path is a symbolic link; leaving it untouched: $PLUGIN_DIR"
  elif [ -d "$PLUGIN_DIR" ]; then
    for entry in "${MANAGED_ENTRIES[@]}"; do
      target="$PLUGIN_DIR/$entry"
      if [ -e "$target" ] || [ -L "$target" ]; then
        rm -rf -- "$target"
        ok "Removed $target"
        removed_count=$((removed_count + 1))
      fi
    done
    if is_dir_empty "$PLUGIN_DIR"; then
      rmdir -- "$PLUGIN_DIR"
      ok "Removed empty plugin directory $PLUGIN_DIR"
      removed_count=$((removed_count + 1))
    else
      info "Kept $PLUGIN_DIR (it still contains files not managed by this installer)"
    fi
  else
    info "Plugin directory not found (nothing to remove): $PLUGIN_DIR"
  fi

  if [ -e "$skill_file" ] || [ -L "$skill_file" ]; then
    rm -rf -- "$skill_file"
    ok "Removed $skill_file"
    removed_count=$((removed_count + 1))
  else
    info "Skill file not found (nothing to remove): $skill_file"
  fi

  if [ -d "$SKILLS_DIR" ] && [ ! -L "$SKILLS_DIR" ]; then
    if is_dir_empty "$SKILLS_DIR"; then
      rmdir -- "$SKILLS_DIR"
      ok "Removed empty skill directory $SKILLS_DIR"
      removed_count=$((removed_count + 1))
    else
      info "Kept $SKILLS_DIR (it still contains other files)"
    fi
  fi

  printf '\n'
  if [ "$removed_count" -eq 0 ]; then
    printf 'Nothing was installed for opencode-office; nothing to remove.\n'
  else
    printf 'Uninstall complete. Restart or reload OpenCode to apply the change.\n'
  fi
  printf 'Other plugins and skills were not touched.\n'
}

print_next_steps() {
  local mode="$1"
  local port="${OPENCODE_OFFICE_PORT:-$DEFAULT_PORT}"
  local base_url="http://127.0.0.1:$port"

  printf 'Done. Next steps:\n'
  if [ "$mode" = "skill" ]; then
    printf '  1. Restart or reload OpenCode so it picks up the skill.\n'
    printf '  2. Use the opencode-office skill from your OpenCode sessions.\n'
    return 0
  fi
  printf '  1. Restart or reload OpenCode so it picks up the plugin.\n'
  printf '  2. Open the dashboard: %s/  (default port 43117; override with env OPENCODE_OFFICE_PORT)\n' "$base_url"
  printf '  3. Open %s/mini manually in a browser for the compact view.\n' "$base_url"
  printf '     The floating-window button (Chrome/Edge) is Windows-only.\n'
  printf '  4. Floating-window logs (Windows only): %%TEMP%%\\opencode-office-floating.log\n'
  printf "  5. Optional checks: run 'npm test' in the repo or plugin directory (requires Node.js >= 20).\n"
  printf "  Note: no network access or 'npm install' is required; the plugin runs inside OpenCode (Bun).\n"
}

# ---------------------------------------------------------------------------
# Parse arguments
# ---------------------------------------------------------------------------

while [ "$#" -gt 0 ]; do
  case "$1" in
    --with-skill)
      WITH_SKILL=1
      shift
      ;;
    --skill-only)
      SKILL_ONLY=1
      shift
      ;;
    --uninstall)
      UNINSTALL=1
      shift
      ;;
    --force)
      FORCE=1
      shift
      ;;
    --plugin-dir)
      if [ "$#" -lt 2 ] || [ -z "$2" ]; then
        usage_error "Option --plugin-dir requires a non-empty directory argument."
      fi
      PLUGIN_DIR="$2"
      shift 2
      ;;
    --plugin-dir=*)
      PLUGIN_DIR="${1#*=}"
      if [ -z "$PLUGIN_DIR" ]; then
        usage_error "Option --plugin-dir requires a non-empty directory argument."
      fi
      shift
      ;;
    --skills-dir)
      if [ "$#" -lt 2 ] || [ -z "$2" ]; then
        usage_error "Option --skills-dir requires a non-empty directory argument."
      fi
      SKILLS_DIR="$2"
      shift 2
      ;;
    --skills-dir=*)
      SKILLS_DIR="${1#*=}"
      if [ -z "$SKILLS_DIR" ]; then
        usage_error "Option --skills-dir requires a non-empty directory argument."
      fi
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    --)
      shift
      break
      ;;
    -*)
      usage_error "Unknown option: $1"
      ;;
    *)
      usage_error "Unexpected argument: $1"
      ;;
  esac
done

if [ "$#" -gt 0 ]; then
  usage_error "Unexpected argument: $1"
fi

if [ "$UNINSTALL" -eq 1 ] && { [ "$WITH_SKILL" -eq 1 ] || [ "$SKILL_ONLY" -eq 1 ]; }; then
  usage_error "--uninstall cannot be combined with --with-skill or --skill-only."
fi
if [ "$SKILL_ONLY" -eq 1 ] && [ "$WITH_SKILL" -eq 1 ]; then
  usage_error "--skill-only cannot be combined with --with-skill."
fi

if [ -z "$PLUGIN_DIR" ]; then
  PLUGIN_DIR="$DEFAULT_PLUGIN_DIR"
fi
if [ -z "$SKILLS_DIR" ]; then
  SKILLS_DIR="$DEFAULT_SKILLS_DIR"
fi
PLUGIN_DIR="$(to_abs_path "$PLUGIN_DIR")"
SKILLS_DIR="$(to_abs_path "$SKILLS_DIR")"

# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------

if [ "$UNINSTALL" -eq 1 ]; then
  do_uninstall
  exit 0
fi

if [ "$SKILL_ONLY" -eq 1 ]; then
  check_skill_source
  # Ownership guard: only the skills destination is touched in --skill-only.
  guard_skill_destination install
  printf 'opencode-office skill installer\n'
  printf '  Source:    %s\n' "$SCRIPT_DIR"
  printf '  Skill dir: %s\n' "$SKILLS_DIR"
  printf '\n'
  install_skill
  printf '\n'
  print_next_steps skill
  exit 0
fi

check_repo
if [ "$WITH_SKILL" -eq 1 ]; then
  check_skill_source
fi

# Preflight safety and ownership guards: refuse before writing anything.
if same_path "$PLUGIN_DIR" "$SCRIPT_DIR"; then
  fail "Refusing to use the repository checkout itself as the plugin destination: $PLUGIN_DIR. Pass a different --plugin-dir."
fi
if [ "$WITH_SKILL" -eq 1 ] && same_path "$SCRIPT_DIR/SKILL.md" "$SKILLS_DIR/SKILL.md"; then
  fail "Refusing to install SKILL.md onto the repository source itself: $SKILLS_DIR/SKILL.md. Choose a different --skills-dir."
fi
guard_plugin_destination install
if [ "$WITH_SKILL" -eq 1 ]; then
  guard_skill_destination install
fi

printf 'opencode-office installer\n'
printf '  Source:     %s\n' "$SCRIPT_DIR"
printf '  Plugin dir: %s\n' "$PLUGIN_DIR"
if [ "$WITH_SKILL" -eq 1 ]; then
  printf '  Skill dir:  %s\n' "$SKILLS_DIR"
fi
printf '\n'

install_plugin
if [ "$WITH_SKILL" -eq 1 ]; then
  install_skill
fi
printf '\n'
print_next_steps plugin
