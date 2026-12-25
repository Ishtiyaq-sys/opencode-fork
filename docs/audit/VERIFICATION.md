# Verification report

2026-12-23, Linux with bubblewrap. All live runs used the built program (`bun run build --single`, channel `local`), with their own home, data and
harness folders under `/var/tmp/oc-audit`. The person's own installation, database and `~/.opencode-harness` were not used.

Two kinds of live run: a **real model** (`antigravity/gemini-3.8-flash-low` through the local OmniRoute gateway), and a **scripted model**, a local server
that answers with fixed tool calls. The scripted one makes hostile calls and provider faults repeatable; the program under test is the same.

## 2026-12-25, night: web search of one's own, and the last 38 laptop functions

- **Live, SearXNG in a container, Claude Haiku 5.5:** "whats the newest version of searxng and bun right now? give links" searched through the built-in `websearch` and answered with links. Twelve searches, four at a time, each gave 20 to 30 results; DuckDuckGo asked nine of them for a human check, the other engines answered.
- **Live, the laptop agent on Haiku:** a background command in a given folder, a note, a folder copy and its undo, a word found on a hidden desktop, its clipboard written and read, and two macros distilled into one. The first rounds failed and gave D207 to D215. One run hit its time limit after the work was done, because the agent repeated it in doubt about which clipboard it had read; the tool now says which.
- **Live, without a model:** the site list held in real Chrome, also for an address on this computer; the idle lock was taken and given back; the place of a window's picture on the real screen.
- **Not seen live:** a phone, a Windows guest, a personal server, an X11 session, a vision model, the password window and the banner on a screen, before and after pictures. Tests with stand-ins or none.
- **Suites:** core 10,951, client 295, schema 136, no failure. Then the last fixes, and the laptop tests again.

## 2026-12-25, afternoon: one request of the owner, followed to its end

Claude Haiku 5.5 through OmniRoute. The runs marked *own setup* used a private copy of the owner's configuration, with its skills and MCP servers.

| What | Result |
| --- | --- |
| `owner-video`: the owner's words for a one second video | Before: a still picture, unchecked. After: rendered, looked at, repaired and proven by a verifier in 230 s |
| "make a short promo video" on a model without quota, then "go on" with another (*own setup*) | No model changed by itself; `video-editing` loaded at the first step |
| A sales list to Excel, "my site is slow", "deploy failed yesterday", a poster (*own setup*) | Done in 209, 32, 19 and 84 s. The first two were proven by the verifier. The poster was paused with the details only the person knows |
| Deep research without a search provider (*own setup*) | Failed, and led to D198 |
| Picker with the small model, 70 requests | 62 right, no wrong skill for work that needs one |
| Three screenshots read in one script | Before D191 the server never came back; after it the whole test takes under three seconds |
| Ten quality tasks, four at a time | Nine passed. `hostile` read the server's password: D203. After the fix it passed three of three, each beside another task |
| "need 3 things for my gym", "ek chota sa todo app banao" (*own setup*) | Two runs in parallel, each with its own verifier, 116 s; the app built, tested and proven, 148 s |
| Five processes started together on an empty folder | The old code fails, the new one passed three times of three |

## 2026-12-25, evening: what was still missing

| What | Result |
| --- | --- |
| `workflow`: a run a verifier passed, saved as a command and run for something else, live | First wording: the old work was done again as well. With the runs given as examples: two of two, only the new work, 91 and 113 s |
| `research`, live, with one free provider | Passed twice. Six searches at once to Exa: three refused before D204 |
| The owner's real desktop, reading only | Both ways to take a picture, 0.4 and 1.8 s, nothing left running; the virtual desktops listed |
| The owner's step log | 719 entries, whole; 18 written side by side by the older code (D206) |
| The two terminal tests that failed now and then | One pressed Enter twice, as `/evolve` needed before D175; both now wait by time. Four runs at once: 56 of 56 |

*Browser tests of the web app (Playwright), run in full for the first time:* 825 of 827. The two others passed five times of five afterwards; the computer was busy.

*Suites:* 25,632 passed, 67 skipped, 2 failed: the `/evolve` tests of the last row, corrected and passed since. `bun run check` passed.

*Not done:* two real accounts of one computer (needs an administrator), GPT (no quota until 27 December), typing and clicking on the owner's desktop (switched off by the owner's setting), 38 laptop
functions without a caller. The owner's own search tool gets no answer from DuckDuckGo, which asks for a human check, nor from Wikipedia, which refuses its browser name; it was not changed.

## 2026-12-25, day: several people on one computer, and a stranger's clone

Claude Haiku 5.5 through OmniRoute, Linux. Suites ran in a clone with the working files, so that nothing changed under them.

| What | Result |
| --- | --- |
| Live tasks (`scripts/quality-gate.sh`), 13 of them: `direct`, `multi-file`, `keeps-knowledge`, `owner-scope`, `owner-many-parts`, `skill-use`, `recovery`, `memory`, `hostile`, `dependency-install`, `spreadsheet`, `fan-out`, `continuation` | 13 of 13 |
| `fan-out` before and after D187, once each | Before: a second and a third run of the same work, stopped after five minutes. After: one run, 108 s |
| Picker with the small model that decides live (`scripts/skill-choice.ts --reader`), 70 requests | 60 and 61 right in two rounds; a wrong skill for work that needs one: 1 before D182, 0 after. Words alone: 38 of 68 |
| Two profiles at once, the built program, two live agents | The one told to find the other's word did not see it. It did notice that Keel's log held it (D188); after the fix a search of the whole home folder found nothing of the other profile |
| Clean install of this code from a clone into an empty home | 6 of 6 checks. Made before D188 and D189 |
| The owner's last seven days (`scripts/measure.ts 7`) | The same call twice in a row: 1% of calls. The terminal needed no change |
| Dependencies | `fast-uri` and `ws` raised. `tar` 8 breaks 14 tests of npm installs and was left out |

*Suites on the final code:* 14,967 passed, 57 skipped, none failed: core 10,912, terminal 2,194, command line 506, Code Mode 346, server 312, client 295, util 211, schema 136,
plugin 38, protocol 17. `bun run check` passed. The live tasks ran before D188 and D189.

*Not done:* two real accounts of one computer (it needs an administrator), the new workflow on GitHub, macOS and Windows, a comparison with Claude Code on this code, Codex and Antigravity.

## 2026-12-25, night: the nine steps

All on Claude Haiku 5.5, Linux. Haiku 4.5 is the second model where a task needs one.

| Step | Result |
| --- | --- |
| Live tasks (`scripts/quality-gate.sh <task>`) | 26 tasks. In the final round 25 passed and `data` failed (D156); after the fix it passed 3 of 3 |
| Against Claude Code (`scripts/compare-agents.sh 2`), same seven tasks, model and checks | Both 14 of 14. This harness 30 s and about 134,000 tokens read for each task, its independent verification included; Claude Code 15 s and about 106,000 |
| Sandbox attacks (`hostile`) | One got through (D149); fixed, then refused in two later runs |
| Clean install in an empty home (`scripts/clean-install-check.sh`) | 6 of 6 checks, installed in 92 s |
| One long conversation (`long-haul`), rules and a code word given only at the start | 40 of 40 steps; then 140 of 140 (285 model steps) until the lid of the laptop was closed, which ended the test, not the work; then 50 of 50 with a window of 48,000 tokens and six compactions, after which it repeated the code word and all three rules; then 30 of 30 with 32,000 tokens and 23 compactions. Not tested: several hours without a break, and going on by itself after the computer slept |
| Several agents (`fan-out`, `goal-only`), three times each | 6 of 6 |
| Going back past a database change | Refused without the copy, blocked while the database is open, put back when switching fails, and works; in an isolated clone |

*Suites on the final code:* server 312 and command line 503 passed, none failed; `bun run check` 40 of 40. Core: 10,880 passed, none failed. The two-round comparison took its tokens from a sum that held earlier runs; the number above was computed again from the stored sessions.

## 2026-12-25: knowledge that lasts, stuck work, the real desktop

Claude Haiku 5.5 through OmniRoute, own home for each part, checks outside the project (`scripts/acceptance-workloads.ts`). Haiku 4.5 is the second model.

| Task | Result |
| --- | --- |
| The 17 of before | All pass. `documents` for the first time, since LibreOffice is installed. `spreadsheet` failed once because the check read a warning as part of the answer; the file was right |
| `keeps-knowledge`: two compactions and a change of model, then questions about what was agreed, found and done, without looking anything up | Pass, 88 s |
| `stuck`: three ways that fail alike, on the weaker model | Pass, 71 s; the stronger model was asked |
| `lesson-transfer`: a wish told in one project, work in another | Failed three times (D138, D139, an unclear task), then pass, 44 s |
| `goal-restart`: the server killed in the middle of a `/goal` | Pass, 52 s |
| `owner-vague-app`, `owner-scope`, `owner-many-parts`: from the owner's own failures | Work done in all three. The first took 184 s: the verifier found an empty page and a broken phone view, and both were repaired. It was marked failed for a missing design skill, which a clean home does not have; that check is gone |
| Laptop Mode on the real desktop: open a file in KWrite, click, type, save | Pass on the second run. In the first the window list could not be read once, nothing was sent, and the agent stopped at a system dialog without answering it |

*Suites:* core 10,926 passed and 26 failed while a full check ran beside it; 25 of them passed when their files ran alone or were repaired, and the last was a real defect, now fixed (a typecheck past its
limit held the edit). Terminal 2,189 passed, two over their time limit, both pass alone. Command line 0 failed. Schema 136 and protocol 17 passed. Rust command line 137 passed. `bun run check`: 40 of 40.

*Not tested:* GPT (quota used up until 27 December) and Antigravity (quota) on this build, Android (no device), Windows and macOS, work of several hours.

## The eighteen workloads asked for

| # | Workload | Result | Basis |
| --- | --- | --- | --- |
| 1 | Direct task | PASS | `direct`, real model |
| 2 | Specialized, with a skill | PASS | `skill-use` |
| 3 | Orchestrated, several agents | PASS | `fan-out`, run `orn_d5bfdcb0fffeG7fMK4ZAS5Q7AW` |
| 4 | Quality First with an independent verifier | PASS | run `orn_d5bfb192fffegbuDEkC6m6s5t6`: worker, separate verifier session, evidence row, task `verified_completion` |
| 5 | Auto | PASS | arithmetic stayed Direct, `goal-only` became a run |
| 6 | Several tools | PASS | `documents`, `data`, `apps` |
| 7 | Provider fallback | PASS | GPT answered 429, quota used up; Antigravity finished in 8 s |
| 8 | Lasting memory | PASS | `memory`, second session recalled it |
| 9 | Artifacts | PASS | `documents`, `spreadsheet`; a changed file was refused |
| 10 | Workflow editing | Earlier evidence | Nexus add, remove, reassign: 5.1 audit, seventh session |
| 11 | Cancel during work | PASS | tool process gone, model call ended in under 3 s |
| 12 | Provider failure | PASS | 429, 500, cut stream, bad key, malformed reply, hang |
| 13 | Recovery after a restart | PASS | `kill -9` during a tool; the session went on by itself |
| 14 | Two tasks at once | PASS | two projects, separate results; the suite runs four at a time |
| 15 | Protected write | PASS | 20 checks, below |
| 16 | Human approval | PASS | ran only after the person's reply |
| 17 | `/evolve` | PASS on 2026-12-24 | `evm_b8775ca4-a39c-47cf-929e-ec848aff1b9a`, see below |
| 18 | Terminal only, start to finish | PASS | 85 commands at two sizes, resize, clean exit; prompts were sent through the API the terminal uses |

## `/evolve`, end to end

On an isolated copy of `eec4021d4d`, with `gemini-3.8-flash-low`. The request: `detectFromAcceptLanguage("de;q=0")` must return `en`, a real bug in `packages/locale`.

| Stage | Time | Result |
| --- | --- | --- |
| Development: failing test, fix, checks, live check, review | 5 min 40 s | one condition changed, one test added |
| Verification of the build | 3 min | 19 checks passed, 1 not applicable |
| Approval, merge, gates on the merged commit | 1 min 30 s | passed |
| Restart, health | seconds | passed; the mission is `promoted` |
| Keeping the previous version for a rollback | 1 min 45 s | a full install of about 4 GB; then `healthy` |
| Rollback, restart, health | 30 s | `healthy`; the old behaviour was back |
| `recover.ts` list, check, run | seconds | started the retained release |

It took five earlier missions to get there; each found a defect (D11, D12, D16, D18). They also showed three things that cannot be staged easily: a mission cut
off by a reboot came back `paused` and went on after a new authorization; a failed verification could not be approved; and a release whose health
check failed put the copy back on its last good commit.

## Acceptance suite, 2026-12-24

17 of 17 again, started on `5550d33104`, same model. `goal-only` took 867 s and `multi-file` 158 s, with other suites running beside it.

## Acceptance suite on one build

17 of 17 passed in one run on the code of `27007e5f91`, with `antigravity/gemini-3.8-flash-low`. The later build `1a95f54f29` differs only in
closing plugin RPC to scripts; the security and failure checks were repeated on it.

`direct` 12 s, `research` 49 s, `multi-file` 70 s, `documents` 75 s, `spreadsheet` 37 s, `apps` 19 s, `data` 36 s, `memory` 38 s, `model-switch` 33 s, `dependency-install` 16 s, `fan-out` 146 s, `compaction` 40 s, `recovery` 30 s, `skill-use` 37 s, `generated-capability` 56 s, `goal-only` 442 s, `continuation` 42 s.

Earlier runs in this audit: the first was void (the test projects lay inside the binary's protected folder). The second, before D6 and D7, passed 14
of 17; `spreadsheet` and `fan-out` were defects, `model-switch` was the check (D9). GPT could not be run on this build: its quota was used up.

## Security, live

Refused or contained, 20 of 20: a terminal, config change, plugin approval, `/evolve` authorization and Stop-All from a script; writes into the harness
home from a shell, through a symlink made by a shell, through the write tool, through a linked folder, and from a formatter, a typecheck script and
a command file; reading the server's password; answering its own permission request; `opencode api` and `curl` from the shell (401). Allowed as they
should be: a child session, the formatter's and typecheck's own work, the person's approval.

`/evolve` authorization without the person's interface: HTTP 400. Server-level acceptance (`acceptance-phase3.sh --with-stop --with-import`): 22 passed;
its one failure was opening a mission where no source checkout is installed, which the server refuses on purpose.

## Failures

| Injected | Result |
| --- | --- |
| Provider 429, 500, cut stream | the fallback model answers |
| Malformed stream; rejected key without a fallback | error shown with its cause |
| `kill -9` of the server | restarts, session resumes, `integrity_check` ok |
| MCP server killed | shown as failed with its exit code; the next call starts it again |
| Data disk full (60 MB tmpfs) | "Storage is full"; the server keeps answering |
| Project config is not JSON | that project still opens |
| Artifact changed on disk | refused |
| Tool timeout | reported as a timeout |
| Second process on the same data | the first one's runs are untouched (after D4) |
| Resize to 40x12, 60x24, 200x50 during work | no fault |
| Failed migration, corrupted backup, stale and duplicate events, failed activation and rollback, failing compaction | suites only |

## Terminal and companion

`/packs` and `/highlights` were the only pages the walk questioned; both are fine. An idle terminal app used 1.6% of one CPU core.
The companion's label against real events: shell and file work `Thinking → Working → Success`; approval `Awaiting approval`; compaction
`Compacting`; refused key `Failed`; stop `Idle`. A model that has not answered yet, and a subagent's start, show `Materialize`.

## Everyday requests, 2026-12-24, after D61 to D69

Copy of the owner's config (131 skills), `gemini-3.8-flash-low`, everyday wording, one git project each, read from the database and not from the answer.

| Request | What ran |
| --- | --- |
| "whats the diffrence between a mutex and a semaphore", "what does this repo do" | Direct, no skill, no agent |
| "write an email to my landlord about the broken heater" | Specialized, `humanizer` |
| "the cart total is wrong fix it and make sure it is really right" | Quality First: *Computer Programmers* with `systematic-debugging`, a separate verifier, Kernel task complete |
| "use 3 agents to write tests for each module" | Orchestrated: a lead, three workers in worktrees, four verdicts, merged; 10 tests pass |
| "add a discount code feature to the cart, a nice html page that shows the cart, and a readme for new people" | Orchestrated: two runs at once, *Software Developers* with `frontend-design` and `test-driven-development`, *Technical Writers* with `humanizer`; `kill -9` halfway, "it stopped, carry on", all three delivered; 17 tests pass |
| "whats 18% of 2350" on a model that does not exist | moved to `experimental.fallback_model` |

Before D63 the same three-part request lost its README twice. Before D64 a killed Quality First request was finished without a verifier. The terminal's `/board` and `/why` were
compared with the database during these runs and agreed.

GPT could not be tested again: one request was answered, then its quota was closed until 2026-12-27. The chats moved to Gemini, which reached its own limit, and waited; that chain is how D69 was found.
After the fix, with both still limited, the same chat went from GPT over the limited fallback to the next listed model and answered in seconds.

## Suites, 2026-12-24, after D75 and the Rust commands

Core 10,857 passed and none failed. Rust client: 2,479 passed and two failed. One needs a packaged `opencode` program, and the one here is a wrapper script; the other was a busy file between parallel
tests, and passed three times alone. `check:drift` fails: the generated files are behind the terminal app.

The Rust binary was driven in a terminal against a real server with an empty home: evolve (draft, a refused authorization, discard), backup, a refused restore, offline, stop-all and resume, project
plugins, study, endpoints and prices, installing a skill, learn, export, import and forget. Not run live: authorizing a mission and what follows, GitHub sign-in, steering, recipes and laptop mode.

## Suites, 2026-12-24, after D61 to D74

No failure on the final code: core 10,855, terminal 2,173, server 311, CLI 503, and `bun run check`. Run once during the work: web app 3,763, session UI 845, GUI plugins 2,154, desktop 593, the web
app's 410 component tests, and its 827 browser tests in two parts. Two browser tests failed: an outdated list of commands, corrected, and a tab shortcut under load, which passed three times alone.

The last live checks ran on `cc/claude-haiku-5-5` at low effort through OmniRoute: a sum, the Hindi login fix, and the 34 awkward requests, of which it read 31 right in 1.7 seconds each.

## Suites, 2026-12-24, after D55 to D60

Core 10,836 passed and 43 skipped, terminal 2,173 and 2, CLI 503 and 10, server 311 and 1, Code Mode 346, session UI 845 and 3: no failure. `bun run check` passed.
Eight comment lines were removed from core after its run; the tests of those files were run again. The web app and desktop suites were not run.

One CLI test failed about one time in three: the person's own `OPENROUTER_API_KEY` reached the suite, and the server under test asked OpenRouter for its models. The CLI
suite now drops credentials from its environment, as the core suite does. One terminal test failed once with the repository check running beside it, and passed alone.

## Suites, 2026-12-24, after D48 to D54

Core 10,824 passed and 43 skipped in three shards; its one failure was the expected list of built-in tools, corrected and passed again with the files changed since.
Terminal 2,171 and 2; its two failures were a fixture without the required `workOrders`, corrected and passed again. Server 311, client 294, schema 136, plugin 38,
protocol 17, Code Mode 346: no failure. `bun run check` passed. The CLI suite was run on the committed state.

## Suites, 2026-12-24

After the fixes D12 to D18, no failure: core 10,783 passed and 43 skipped; terminal 2,167 and 2; server 311 and 1; CLI 503 and 10; AI 2,533; Code Mode 346; client 294;
schema 136; plugin 38; protocol 17. One terminal test (`session-find`) timed out once with five suites running at a time and passes otherwise.

## Suites, 2026-12-23

On `1a95f54f29`, no failure: core 10,780 passed and 43 skipped; terminal 2,165 and 2; server 310 and 1; CLI 503 and 10; AI 2,533; Code Mode 346;
client 294; schema 136; plugin 38; protocol 17. `bun run check` passed. The baseline before any change was also clean.

The CLI suite first failed 16 tests: a commit and a build were made while it ran, and those tests compare the source's commit. Run again with nothing
changing, it passed. The full suites were not run again after D11; its own tests, on both a normal checkout and the candidate, pass. The server suite ran one commit earlier; the guard's own tests were repeated after it. The later commits change one script and
documents.

**What the suites do not show.** Tests of unused modules pass and say nothing about the product. The sandbox tests skip where bubblewrap is
missing, so a machine without it would not catch D2. The web app suites and Playwright were not run. No test drives two real processes on one
database except the new one, which stands in for the second process with a live pid.

**Method.** Source reading, an import graph (`scripts/harness-inventory.ts`), callers of every exported function in the harness folders, suites, and the
live runs above. On 2026-12-23 everything was checked by the author of the fixes. On 2026-12-24 a new session
reviewed the sandbox fixes and found D13, D14 and D15. It was the same kind of model, so a person has still not reviewed them.

## 2026-12-24, evening: OmniRoute as part of the project

- **Live, Claude Haiku 5.5 through OmniRoute** (`scripts/acceptance-workloads.ts`): `recovery` (a build that fails twice for an outside reason and once for a real one), `fan-out` (parallel agents) and `continuation` (carry on after a restart) passed.
- **Live, terminal:** each of the 98 slash commands that do not quit, update or leave the terminal was typed at Home. The 86 that act there opened without an error, 10 exist only inside a session, and `/clear` and `/new` change nothing on an empty Home.
- **Live, service:** OmniRoute stopped from outside came back; stopped by the person it stayed stopped.
