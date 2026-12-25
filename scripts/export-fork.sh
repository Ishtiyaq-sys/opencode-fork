#!/usr/bin/env bash
# Copies what other people need from the last commit into a folder with a git repository of its own, ready to push. Nothing here is moved or changed.
#   scripts/export-fork.sh --commit ["message"] [folder]     also commits the copy, when nothing was found that may not be published. It never pushes.
#   scripts/export-fork.sh [folder]     default: opencodefork, inside this project and ignored by it. Run it again to refresh the copy.
# Left out: skills (people download them with setup.sh), OmniRoute's source (its published build is what runs), local state, research, reports, the OpenCode team's websites and their workflows.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
COMMIT=0 MESSAGE=""
if [ "${1:-}" = --commit ]; then
  COMMIT=1
  shift
  if [ $# -gt 0 ]; then MESSAGE="$1"; shift; fi
fi
OUT="$(realpath -m "${1:-$HERE/opencodefork}")"
if [ -e "$OUT" ] && [ -n "$(ls -A "$OUT" 2>/dev/null)" ] && [ ! -f "$OUT/.git/exported" ]; then echo "$OUT is not empty and was not made by this script" >&2; exit 1; fi
KEEP=(
  packages patches script scripts agents vendor/companion docs specs/plan/evidence/K4_CONTAINER_BACKEND_DECISION.md MasterSkill/keel
  MasterSkill/docs/{ARCHITECTURE,COVERAGE,EVIDENCE_M3,REVIEW}.md
  .opencode/opencode.jsonc .opencode/.gitignore .opencode/env.d.ts .opencode/tui.json .opencode/agent .opencode/command .opencode/glossary .opencode/themes .opencode/tool
  .opencode/skills/{effect,focus-states,opencode-dev,pull-request,rtl-aware-development,sample-skill,tui-tests,unit-tests,app-e2e-tests,component-tests}
  .github/TEAM_MEMBERS .github/workflows/harness.yml .github/actions/setup-bun .github/ISSUE_TEMPLATE .github/pull_request_template.md
  .editorconfig .gitattributes .gitignore .gitleaksignore .oxlintrc.json .prettierignore
  AGENTS.md CHANGELOG.md CODE_OF_CONDUCT.md CONTRIBUTING.md LICENSE README.md SECURITY.md
  bun.lock bunfig.toml install package.json setup.sh update.sh tsconfig.json turbo.json
)
DROP=(
  packages/data packages/core/test/creator-scripts.test.ts 'scripts/*.report.txt' 'scripts/*.live-*.txt' docs/harness-implementation-todo.md docs/harness-master-checklist.html script/omniroute-build.ts
  'MasterSkill/keel/dist' 'MasterSkill/keel/dev' 'MasterSkill/keel/e2e/results'
  # Pages, notes and test leftovers that agents made here; the program uses none of them.
  'packages/cli/*.html' 'packages/cli/src/*.html' packages/cli/src/{app.js,server.js,styles.css,validation.test.ts} packages/cli/packages packages/cli/research_notes
  'packages/core/?object Object?/*'
)
cd "$HERE"
[ -z "$(git status --porcelain --untracked-files=no -- "${KEEP[@]}")" ] || echo "note: changes that are not committed are not in the copy"
if [ -f "$OUT/.git/exported" ] && git -C "$OUT" rev-parse -q --verify HEAD >/dev/null && [ -n "$(git -C "$OUT" status --porcelain)" ]; then
  echo "$OUT has changes that are not committed. Commit or undo them first: a new copy would replace them." >&2
  exit 1
fi
# Before anything is removed: a path that is gone from the project must not leave an empty copy behind.
git archive HEAD -- "${KEEP[@]}" "${DROP[@]/#/:(exclude)}" >/dev/null
mkdir -p "$OUT"
[ -d "$OUT/.git" ] || git -C "$OUT" init -q -b main
# Files of an earlier copy that are gone here go there too; its history, packages and builds stay.
git -C "$OUT" ls-files -z | (cd "$OUT" && xargs -0 -r rm -f --)
git archive HEAD -- "${KEEP[@]}" "${DROP[@]/#/:(exclude)}" | tar -xv -C "$OUT" | grep -v "/$" >"$OUT/.git/exported"
cd "$OUT"
# The translations of the README describe the original OpenCode.
bun -e '
const text = await Bun.file("README.md").text()
await Bun.write("README.md", text.replace(/<p align="center">\n  <a href="README\.md">[\s\S]*?<\/p>\n\n/, ""))
const pkg = await Bun.file("package.json").json()
pkg.workspaces.packages = pkg.workspaces.packages.filter((item) => !/^services|^packages\/data/.test(item))
delete pkg.scripts["dev:site"]
delete pkg.scripts.sso
delete pkg.scripts.prepare
delete pkg.scripts["omniroute:build"]
await Bun.write("package.json", JSON.stringify(pkg, null, 2) + "\n")
'
bun install --lockfile-only >/dev/null
# Exactly the files of the copy: some are hidden by ignore rules, and a build in this folder leaves others.
git add -A
git add -f --pathspec-from-file=.git/exported
bun scripts/release-check.ts || { echo "The copy is in $OUT, but the findings above must be solved before it is pushed." >&2; exit 1; }
echo "$OUT: $(git ls-files | wc -l) files, $(git ls-files -z | du -ch --files0-from=- | tail -n 1 | cut -f 1) on disk."
if [ "$COMMIT" = 0 ]; then echo "Look at it, then: cd $OUT && git commit"; exit 0; fi
if git diff --cached --quiet; then echo "Nothing changed since the last copy."; exit 0; fi
git commit -q -m "${MESSAGE:-$(git -C "$HERE" log -1 --format=%s)}"
echo "Committed as $(git rev-parse --short HEAD). To publish: cd $OUT && git push"
