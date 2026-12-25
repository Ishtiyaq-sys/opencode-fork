#!/usr/bin/env bash
# A4: install this harness on another machine from a checkout of this branch, then point to the guided setup (/setup, E1).
# Run it yourself in your own terminal: it writes ~/.opencode, ~/.opencode-harness and ~/.config/opencode.
#   scripts/install-harness.sh            build, install, supervisor, background service, factory version
#   scripts/install-harness.sh --dry-run  print each step and run none
#   scripts/install-harness.sh --keel     also deploy the Keel side (needs Keel installed separately)
# It deletes nothing. Each step can be re-run; a step that fails stops the script with its reason.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
DRY=0
KEEL=0
for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY=1 ;;
    --keel) KEEL=1 ;;
    -h|--help) sed -n '2,7p' "$0"; exit 0 ;;
    *) echo "unknown option: $arg" >&2; exit 2 ;;
  esac
done

step() {
  echo "==> $1"
  shift
  if [ "$DRY" = 1 ]; then echo "    $*"; return 0; fi
  "$@"
}

for tool in bun git; do
  command -v "$tool" >/dev/null || { echo "missing $tool: install it first (https://bun.sh for bun)" >&2; exit 1; }
done

# A connection that dies (sleep, another network) leaves bun waiting for ever. What was downloaded is kept, so another try is short.
step "Install dependencies" bash -c "cd '$HERE' && for try in 1 2 3; do timeout 600 bun install --frozen-lockfile && exit 0; echo 'Trying again: the download stopped or failed' >&2; done; exit 1"
# --skip-install: the host packages came with bun install; the build's own install would add other platforms' packages to package.json.
# The channel must be local: a build named after the branch is a release build, which keeps every harness flag off.
step "Build the opencode binary for this machine" env OPENCODE_CHANNEL=local OPENCODE_VERSION="local+$(git -C "$HERE" rev-parse --short=10 HEAD)" bash -c "cd '$HERE/packages/cli' && bun run build --single --skip-install"
BINARY="$(find "$HERE/packages/cli/dist" -path '*/bin/opencode' -type f 2>/dev/null | head -n 1 || true)"
if [ "$DRY" = 0 ] && [ -z "$BINARY" ]; then echo "the build left no dist/*/bin/opencode" >&2; exit 1; fi
step "Install the binary and put it on PATH" "$HERE/install" --binary "${BINARY:-<built binary>}"
step "Install the supervisor into the harness home" bun "$HERE/packages/core/src/orchestration/supervisor/revive.ts" install
step "Install the list of specialists" bash -c "mkdir -p '${OPENCODE_HARNESS_HOME:-$HOME/.opencode-harness}/agents' && cp -R '$HERE/agents/.' '${OPENCODE_HARNESS_HOME:-$HOME/.opencode-harness}/agents/'"
# The factory version is recorded in the database, which a first start of the service creates.
# Restarted, so an upgrade runs the build just installed.
step "Start the background service" "$HOME/.opencode/bin/opencode" service restart
# The factory version every later rollback can return to (V3). A re-run captures another version; the oldest stays the factory.
step "Record the factory version" bash -c "cd '$HERE' && bun scripts/harness-version.ts capture \"\$(git rev-parse --short HEAD)\""
if [ "$KEEL" = 1 ]; then step "Deploy the Keel side" "$HERE/scripts/deploy-keel.sh"; fi
echo "Done. Open a new terminal, run: opencode. Then type /setup for the guided setup (provider, model, packs, apps, safety) and /doctor to check everything."
