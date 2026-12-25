# Publish

This project holds local state, research and skills that must not be published. People get a copy of it instead:

```bash
scripts/export-fork.sh --commit        # copies the last commit's files into opencodefork/, a git repository of its own, checks and commits them
cd opencodefork
git show --stat                        # look at it
git remote add origin <address of your empty GitHub repository>
git push -u origin main
```

Go on developing here. After new commits:

```bash
scripts/export-fork.sh --commit "what is new"
cd opencodefork && git push
```

People then get it with `./update.sh`. Do not edit files in the copy: the next run replaces them. It leaves the history of the copy alone, and it never copies the history of this project, which holds two
skills whose licence forbids it. The script ends with an error when `scripts/release-check.ts` finds a credential, a closed licence or a personal file.

On GitHub, turn on "Private vulnerability reporting" in the repository's settings. `.github/workflows/harness.yml` runs lint, types, tests, the checks of the content and a
clean install; the workflows of the OpenCode team are not in the copy.

Before a release: `bun run check`, `scripts/clean-install-check.sh` (about 6 GB) and `scripts/quality-gate.sh` (live tasks on Claude Haiku).

## Licences

The project is MIT, as is OpenCode, whose copyright line in `LICENSE` must stay. `agents/` is made from O*NET data under CC BY 4.0, see its README.
Skills are not part of the copy: `scripts/skills.json` names their repositories and licences.

## Known faults in dependencies

`bun audit` on 2026-12-25: 3 critical and 46 high. What they are in:

| Package | Used by | Why it stays |
| --- | --- | --- |
| `vite` (3 critical) | Development server of the web app and site | Not in the program. Do not open that server to a network |
| `tar` (22 high) | `pacote`, which installs npm plugins and MCP servers | `pacote` 22 still needs version 7, and version 8 breaks the install (14 tests). Install only packages you trust |
| `undici`, `sharp`, `ws` 8.21 | `miniflare`, for tests and the site | Not in the program; it uses newer ones |
| `ws` 8.22 | `@effect/platform-node-shared` | Waits for Effect |
| `@xmldom/xmldom`, `domutils`, `happy-dom`, `parse5` | Desktop packaging, icons, tests | Not in the program |
| `dompurify` | Web app | Waits for upstream |
| `zod` 3 | `gitlab-ai-provider` | Waits for upstream |
