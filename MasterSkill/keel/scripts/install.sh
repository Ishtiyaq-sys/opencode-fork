#!/bin/sh
# Keel portable installer. Safe to re-run. Changes only: ~/.local/share/keel/runtime/<version>, the `current` link, ~/.local/bin/keel.
# Shared/global skill directories and other harness configs are NOT touched unless you pass the explicit flags below.
#   --agents           also link ~/.agents/skills/keel (read by Codex, OpenCode, Cursor, Gemini/Antigravity CLI)
#   --yes              apply (default is a dry run that prints the plan)
set -eu
here=$(cd "$(dirname "$0")" && pwd -P); [ -f "$here/scripts/build_portable.py" ] || here=$(cd "$here/.." && pwd -P)
skill="$here/dist/portable/keel"; [ -f "$here/SKILL.md" ] && skill="$here"       # run from inside a built skill: use it
yes=""; agents=""
for a in "$@"; do case "$a" in --yes) yes="--yes";; --agents) agents=1;; -h|--help) sed -n 2,7p "$0"; exit 0;; *) echo "unknown option $a" >&2; exit 2;; esac; done
py=$(command -v python3 || true); [ -n "$py" ] || { echo "python3 (>= 3.10) is required" >&2; exit 127; }
[ -f "$skill/SKILL.md" ] || { echo "building the skill from source"; "$py" "$here/scripts/build_portable.py" >/dev/null || exit 1; }
"$py" - <<'PY' || exit 3
import sys, sqlite3
assert sys.version_info >= (3, 10), "Python >= 3.10 required, found %s" % sys.version.split()[0]
c = sqlite3.connect(":memory:"); c.execute("create virtual table t using fts5(a)")
print("python", sys.version.split()[0], "sqlite", sqlite3.sqlite_version, "FTS5 ok")
PY
link=""; [ -n "$agents" ] && link="--link $HOME/.agents/skills/keel"
"$skill/scripts/keel" skill install $link $yes
if [ -n "$yes" ]; then
  mkdir -p "$HOME/.local/bin"; ln -sfn "${KEEL_HOME:-$HOME/.local/share/keel}/runtime/current/scripts/keel" "$HOME/.local/bin/keel"
  echo "installed. Ensure ~/.local/bin is on PATH, then: keel host && keel doctor"
else echo "(dry run: re-run with --yes to apply)"; fi
