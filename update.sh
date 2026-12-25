#!/usr/bin/env bash
# Gets the newest version from GitHub and installs it. Settings, conversations and memory stay.
#   ./update.sh            takes the same options as setup.sh, for example --yes or --no-keel
#   ./update.sh --check    only says whether there is something new
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
BRANCH="$(git symbolic-ref -q --short HEAD)" || { echo "This folder is not on a branch. Run: git switch main" >&2; exit 1; }
git rev-parse -q --verify '@{upstream}' >/dev/null || { echo "The branch $BRANCH has no address to update from. Run: git branch --set-upstream-to=origin/$BRANCH" >&2; exit 1; }
git fetch -q
NEW="$(git rev-list --count 'HEAD..@{upstream}')"
if [ "${1:-}" = --check ]; then
  if [ "$NEW" = 0 ]; then echo "Up to date."; else echo "$NEW new:"; git log --oneline --no-decorate -n 20 'HEAD..@{upstream}'; fi
  exit 0
fi
if [ "$NEW" != 0 ]; then
  [ -z "$(git status --porcelain --untracked-files=no)" ] || { echo "You changed files in this folder. Commit them or put them aside (git stash) first:" >&2; git status --short --untracked-files=no >&2; exit 1; }
  git log --oneline --no-decorate -n 20 'HEAD..@{upstream}'
  git merge -q --ff-only '@{upstream}' || { echo "You have commits of your own. Join them with: git merge origin/$BRANCH, then ./setup.sh" >&2; exit 1; }
# The version is read whole first: under pipefail, grep -q stopping early can fail the program with 23.
elif installed="$("$HOME/.opencode/bin/opencode" --version 2>/dev/null)" && [[ "$installed" == *"$(git rev-parse --short=10 HEAD)"* ]]; then
  echo "Up to date."
  exit 0
fi
exec ./setup.sh "$@"
