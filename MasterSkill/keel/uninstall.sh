#!/usr/bin/env bash
# Removes the Keel plugin and (with --purge) its data. Restores the latest settings backup only with --restore-settings.
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"; PURGE=0; RESTORE=0
for a in "$@"; do case $a in --purge) PURGE=1;; --restore-settings) RESTORE=1;; esac; done
claude plugin uninstall keel@keel-local 2>&1 | tail -1; claude plugin marketplace remove keel-local 2>&1 | tail -1
KEEL_HOME="${KEEL_HOME:-$HOME/.local/share/keel}"; SK="${KEEL_SKILLS_DIR:-$HOME/.claude/skills}"
python3 - <<PY
import os, shutil, json
sk = os.path.expanduser("$SK")
if os.path.isdir(sk):
    for n in os.listdir(sk):
        d = os.path.join(sk, n)
        if os.path.isfile(os.path.join(d, ".keel-lease.json")):
            for dp, dn, fn in os.walk(d):
                os.chmod(dp, 0o755)
                for f in fn: os.chmod(os.path.join(dp, f), 0o644)
            shutil.rmtree(d); print("removed materialized skill", n)
PY
if [ $RESTORE = 1 ] && [ -f "$HOME/.claude/keel-backups/LATEST" ]; then B="$(cat $HOME/.claude/keel-backups/LATEST)"; cp -pv "$B/settings.json" "$HOME/.claude/settings.json" 2>/dev/null || true; fi
[ $PURGE = 1 ] && { chmod -R u+w "$KEEL_HOME" 2>/dev/null; rm -rf "$KEEL_HOME"; echo "purged $KEEL_HOME"; }
echo "done (data kept unless --purge)"
