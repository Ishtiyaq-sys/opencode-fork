#!/usr/bin/env bash
# Sets up OpenCode with the harness on Linux, from this folder. Later, ./update.sh gets and installs the newest version.
#   ./setup.sh                 asks before system packages, Keel, the search server and feature programs, then does the rest
#   ./setup.sh --everything    asks nothing and gets all there is: every skill collection and the tools of every feature
#   ./setup.sh --yes           asks nothing
#   ./setup.sh --no-tools      without the programs for documents, video, speech, CAD and the screen
#   ./setup.sh --dry-run       shows what it would do and changes nothing
#   ./setup.sh --no-skills     without downloading skills        --all-skills   every collection instead of the recommended ones
#   ./setup.sh --no-search     without a web search server of your own (SearXNG in podman or docker)
#   ./setup.sh --no-keel       without Keel (skill registry and checks; needs Python 3.11 or later)
# It writes ~/.opencode, ~/.opencode-harness, your OpenCode settings folder, ~/.local/share/{opencode,keel} and, when missing, ~/.bun.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
YES=0 DRY=0 SKILLS=recommended KEEL=1 SEARCH=1 TOOLS=1
for arg in "$@"; do
  case "$arg" in
    --yes | -y) YES=1 ;;
    --everything) YES=1 SKILLS=all TOOLS=1 ;;
    --no-tools) TOOLS=0 ;;
    --dry-run) DRY=1 ;;
    --no-skills) SKILLS=none ;;
    --all-skills) SKILLS=all ;;
    --no-keel) KEEL=0 ;;
    --no-search) SEARCH=0 ;;
    -h | --help) sed -n '2,11p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "unknown option: $arg (see --help)" >&2; exit 2 ;;
  esac
done
say() { printf '\n==> %s\n' "$*"; }
warn() { printf 'note: %s\n' "$*"; NOTES+=("$*"); }
have() { command -v "$1" >/dev/null 2>&1; }
agreed() {
  [ "$YES" = 0 ] || return 0
  local answer=""
  read -r -p "$1 [y/N] " answer || true
  case "$answer" in y | Y | yes) return 0 ;; *) return 1 ;; esac
}
NOTES=()

[ "$(uname -s)" = Linux ] || { echo "This setup is for Linux. The harness needs its bubblewrap sandbox to run commands." >&2; exit 1; }
# A dry run changes nothing, so it may run as root too.
[ "$(id -u)" != 0 ] || [ "$YES" = 1 ] || [ "$DRY" = 1 ] || { echo "Run it as yourself, not as root: it installs into your home folder. (--yes if you mean it)" >&2; exit 1; }

[ -e "$HERE/.git" ] || { echo "Get this project with git clone, not as a ZIP file: updates and going back to an earlier version need its history." >&2; exit 1; }

say "1/8 System packages"
NEED=()
for tool in git curl unzip bwrap rg python3; do have "$tool" || NEED+=("$tool"); done
if [ "$KEEL" = 1 ] && ! python3 -c 'import yaml' >/dev/null 2>&1; then NEED+=(yaml); fi
# Docker counts only when this user can use it: scripts/searxng.sh needs `docker info` to answer.
if [ "$SEARCH" = 1 ] && ! have podman && ! { have docker && docker info >/dev/null 2>&1; }; then NEED+=(podman); fi
if [ ${#NEED[@]} -gt 0 ]; then
  if have apt-get; then MANAGER="apt-get install -y"; declare -A NAME=([bwrap]=bubblewrap [rg]=ripgrep [yaml]=python3-yaml)
  elif have dnf; then MANAGER="dnf install -y"; declare -A NAME=([bwrap]=bubblewrap [rg]=ripgrep [yaml]=python3-pyyaml)
  elif have pacman; then MANAGER="pacman -S --needed --noconfirm"; declare -A NAME=([bwrap]=bubblewrap [rg]=ripgrep [python3]=python [yaml]=python-yaml)
  elif have zypper; then MANAGER="zypper --non-interactive install"; declare -A NAME=([bwrap]=bubblewrap [rg]=ripgrep [yaml]=python3-PyYAML)
  else
    echo "Install these with your package manager, then run this again: ${NEED[*]} (bwrap is bubblewrap, rg is ripgrep, yaml is PyYAML)" >&2
    exit 1
  fi
  PACKAGES=()
  for tool in "${NEED[@]}"; do PACKAGES+=("${NAME[$tool]:-$tool}"); done
  AS=""
  [ "$(id -u)" = 0 ] || AS="sudo "
  echo "Missing: ${NEED[*]}. Command: $AS$MANAGER ${PACKAGES[*]}"
  if [ "$DRY" = 0 ]; then
    agreed "Run it?" || { echo "Nothing was changed. Run the command yourself, then this again."; exit 1; }
    # shellcheck disable=SC2086
    { [ "${MANAGER%% *}" != apt-get ] || ${AS}apt-get update -q; } && $AS$MANAGER "${PACKAGES[@]}"
  fi
else
  echo "All there."
fi
if have bwrap && ! bwrap --ro-bind / / --dev /dev --proc /proc --unshare-pid true >/dev/null 2>&1; then
  warn "bubblewrap cannot make its sandbox here, so agents would run no commands. On Ubuntu 24.04 and later, allow it: echo 'kernel.apparmor_restrict_unprivileged_userns=0' | sudo tee /etc/sysctl.d/60-bubblewrap.conf && sudo sysctl --system"
fi

say "2/8 Bun"
WANT="$(sed -n 's/.*"packageManager": *"bun@\([^"]*\)".*/\1/p' "$HERE/package.json")"
export PATH="${BUN_INSTALL:-$HOME/.bun}/bin:$PATH"
if have bun && [ "$(printf '%s\n%s\n' "$WANT" "$(bun --version)" | sort -V | head -n 1)" = "$WANT" ]; then
  echo "bun $(bun --version)"
else
  echo "Installing bun $WANT into ${BUN_INSTALL:-$HOME/.bun}"
  [ "$DRY" = 1 ] || curl -fsSL https://bun.sh/install | bash -s "bun-v$WANT"
fi

say "3/8 OpenCode with the harness (a few minutes)"
if [ "$DRY" = 1 ]; then
  if have bun; then "$HERE/scripts/install-harness.sh" --dry-run; else echo "    scripts/install-harness.sh"; fi
else
  "$HERE/scripts/install-harness.sh"
fi

say "4/8 Skills"
case "$SKILLS" in
  none) echo "Left out. Later: bun scripts/get-skills.ts" ;;
  *)
    FLAG=""
    [ "$SKILLS" != all ] || FLAG=--all
    if [ "$DRY" = 1 ]; then echo "    bun scripts/get-skills.ts $FLAG"; else bun "$HERE/scripts/get-skills.ts" $FLAG || warn "some skills were not downloaded; try again with: bun scripts/get-skills.ts $FLAG"; fi
    ;;
esac

say "5/8 Keel"
if [ "$KEEL" = 0 ]; then
  echo "Left out. Later: ./setup.sh"
elif [ "$DRY" = 1 ]; then
  echo "    MasterSkill/keel/scripts/install.sh --yes, then MasterSkill/keel/setup.sh"
elif ! python3 -c 'import sys; sys.exit(sys.version_info < (3, 11))'; then
  warn "Keel needs Python 3.11 or later and was left out; everything else works without it"
elif ! agreed "Install Keel into ~/.local/share/keel and download its reviewed skills (about 230 MB)?"; then
  echo "Left out. Later: ./setup.sh"
else
  LOG="$(mktemp)"
  echo "Working; its report: $LOG"
  # Keel installs only when a person says so: they just did, or chose --yes.
  export KEEL_APPROVE_YES=1
  if { sh "$HERE/MasterSkill/keel/scripts/install.sh" --yes && "$HERE/MasterSkill/keel/setup.sh" --no-codemode; } >"$LOG" 2>&1 </dev/null; then
    echo "Installed."
  else
    tail -n 5 "$LOG"
    warn "Keel was not set up (report: $LOG); everything else works without it. Try again: ./setup.sh"
  fi
fi

say "6/8 Web search"
if [ "$SEARCH" = 0 ]; then
  echo "Left out. Later: scripts/searxng.sh"
elif [ "$DRY" = 1 ]; then
  "$HERE/scripts/searxng.sh" --dry-run 2>/dev/null || echo "    scripts/searxng.sh"
elif [ ! -e "${XDG_CONFIG_HOME:-$HOME/.config}/searxng/settings.yml" ] && ! agreed "Run a search server of your own (SearXNG, about 100 MB, only for this computer, no key needed)?"; then
  echo "Left out. Later: scripts/searxng.sh"
else
  "$HERE/scripts/searxng.sh" || warn "the search server was not set up; everything else works without it. Try again: scripts/searxng.sh"
fi

say "7/8 Tools of single features"
if [ "$TOOLS" = 0 ]; then
  echo "Left out. Later: scripts/feature-tools.sh"
else
  FLAG=""
  [ "$YES" = 0 ] || FLAG=--yes
  [ "$DRY" = 0 ] || FLAG=--dry-run
  "$HERE/scripts/feature-tools.sh" $FLAG || warn "some tools were not installed; only their features need them. Try again: scripts/feature-tools.sh"
fi
export PATH="$HOME/.local/bin:$PATH"

say "8/8 Check"
if [ "$DRY" = 1 ]; then
  echo "Nothing was changed."
  exit 0
fi
"$HOME/.opencode/bin/opencode" --version
# The service was started before the last steps: it finds new programs only after a new start.
"$HOME/.opencode/bin/opencode" service restart >/dev/null 2>&1 || warn "restart the service yourself: opencode service restart"
"$HOME/.opencode/bin/opencode" service status
have node || warn "Node.js is missing; only /omniroute needs it (22.22.2 or later): scripts/feature-tools.sh"
[ ${#NOTES[@]} -eq 0 ] || { printf '\nTo look at:\n'; printf ' - %s\n' "${NOTES[@]}"; }
cat <<'TXT'

Done. Open a new terminal, go to a project and run:  opencode
Then type:  /setup       choose a provider and a model
            /omniroute   connect your AI accounts
            /harness     see every screen
            /doctor      check that all is well
TXT
