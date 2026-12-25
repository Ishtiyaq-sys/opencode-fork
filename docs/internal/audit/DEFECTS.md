# Defects found and fixed

Found in the audit of 2026-12-23. The suites were green before it started (about 17,000 tests), so no existing test saw any of these.
The guards for D1 to D4 were run against the old code and failed there; those for D5 to D7 were only run on the new code.

| ID | Severity | Defect | Commit |
| --- | --- | --- | --- |
| D1 | Critical | A model's script could answer its own permission requests and open a terminal outside the sandbox | `27a356a354`, `1a95f54f29` |
| D2 | Critical | Project code that the harness starts itself ran outside the sandbox | `534b8f80b8` |
| D3 | High | "Forget a project" kept every prompt and answer | `9d9295fb4e` |
| D4 | High | A second OpenCode on the same data ended the first one's live runs | `1427f00b44` |
| D5 | Medium | A refused write gave the model no reason | `ebac30307b` |
| D6 | Medium | Numbers in generated spreadsheets were stored as text | `eacbe4a570` |
| D7 | Medium | Parallel workers the person asked for were dropped | `27007e5f91` |
| D8 | Low | `duration(59960)` shows "60.0s" | `529339869e` |
| D11 | High | `/evolve` missions were blocked by tests that cannot pass inside a candidate | `0e5336ce45`, `0bacd02309` |
| D12 | High | `/evolve` started the program from the wrong folder at every stage, so no candidate could pass and no release could be recovered | `508ac51a68`, `e9acaf890a` |
| D13 | Critical | The fix for D1 could be passed with a semicolon or capital letters in the path | `c7600d3e98` |
| D14 | Critical | `quarantine_run`, meant for unreviewed code, let that code write anywhere, the harness home included | `110bb381cf` |
| D15 | High | A token that may only ring an automation could reach the route that creates one | `e3dfca770e` |
| D16 | Medium | A one-package `/evolve` request ran the whole core suite at every stage | `a90a9f1dd2` |
| D17 | Medium | The model was told nothing about the harness and guessed at its commands | `5550d33104` |
| D18 | High | Deleting any session between an `/evolve` release and the restart rolled the good release back | `eec4021d4d` |
| D19 | Low | Every session warned that `context/inspector` could not be read, though that feature is only switched off | `e5588b950f` |
| D20 | High | Vague requests got no skill, no run and no research: only shared words were matched, and a chosen mode was shown but not acted on | `3b262039d1` |
| D21 | High | An unrecognized request ("whats 18% of 2350") was handed to the model as a software change with tests | `3b262039d1` |
| D22 | High | A chat began at 36k tokens: every skill's full description and the whole text of each default skill | `3a295b226c` |
| D23 | High | Importing a skill sent the full text of all skills to the model, about 250k tokens | `3a295b226c` |
| D24 | Medium | "Unbacked claim" after a check that had run inside a script, costing an extra step | `5f974140d7` |
| D25 | Low | 12,912 tok/s; a whole backup shown as failed for one large file; servers the person switched off shown as warnings | `5f974140d7` |
| D26 | High | Intelligence Studio and `/context` were empty: `knowledge_index`, `advisory_learning` and `context_files` were off even in a local build | 2026-12-24, after `02382879b0` |
| D27 | High | Gemini deleted two uncommitted files nobody asked it to delete, and did not report it | 2026-12-24, after `02382879b0` |
| D28 | Medium | "Check keel for anything useful" in a build request gave the one skill slot to Keel's own skill | 2026-12-24, after `02382879b0` |
| D29 | Medium | Files written by `Bun.write` or the shell were not indexed until the folder was scanned again | 2026-12-24, after `02382879b0` |
| D30 | Medium | Only orchestration runs taught anything, so ordinary chats left Learning at zero | 2026-12-24, after `02382879b0` |
| D31 | High | Subagents started in a chat were on no screen: the board, Nexus, floor and companion read only the run ledger, so `/board` said "0 runs" with four helpers working | 2026-12-24, after `dd2d78f1a5` |
| D32 | High | A subagent's result went only to its parent; nothing reached the shared Blackboard | same |
| D33 | High | Keel gave a helper on "foreign policy and security" the code audit skill, and a default skill (`humanizer`) took the one skill slot of two others | same |
| D34 | High | A request with several deliverables got one skill ("spreadsheet and pitch deck") or none ("README like a human, and in html") | same |
| D35 | High | With the quota gone for 72 hours, every helper retried in place and showed "working"; a real quota error never reached the fallback model | same |
| D36 | Medium | "deepserch" was judged a direct software task, and "crete a website" a question | same |
| D37 | Medium | The open-clause reminder fired while helpers were still working, and the model interrupted all four to repeat itself | same |
| D38 | Medium | A failed or cancelled subagent was shown as "passed" in the chat and on the floor | same |
| D39 | Medium | Doctor: 18 servers the person switched off were "unusable"; nightly backups were never verified or rehearsed, so health stayed degraded; an artifact a later chat rewrote was a "checksum failure" | same |
| D40 | Low | Intelligence Studio: another project's lessons in Memory, all with one title; Research never showed research; empty panes | same |
| D41 | High | A stopped or failed subagent told its parent only "Subagent cancelled", so the parent started a new one that repeated the work; after a restart nothing named the old one | `ac46597352` |
| D42 | High | Automatic compaction began at 85% of the window, and the documented `compaction.trigger` setting was never read | `ac46597352` |
| D43 | High | A chat held one skill for its whole life: "a page with tests" lost the testing skill, loading the prompt improver left no room for the skill of the work, and a second request in the same chat was silently given none | `bdad6e8189` |
| D44 | High | A used-up quota ended the turn unless `experimental.fallback_model` was set, and with it every step first asked the spent model again | `004c3a5e6d` |
| D45 | Medium | After "continue", the new contract recorded the word "continue" as the request, and the new specialist was told nothing of the stopped one | `d7578785db` |
| D46 | Medium | `/why` showed skills suggested before the catalog was read, not the ones Keel allocated | `d7578785db` |
| D47 | Medium | A subagent someone stopped was a red "failed" on every screen, and the floor called an unchecked conversation "passed" | 2026-12-24, after `d7578785db` |
| D10 | Low | `harness-version.ts rollback` offered to apply a rollback it would refuse | `b3c044de96` |
| D9 | Low | An acceptance check called a polite refusal lost context | `11c1d669cb` |

**D1. Scripts acting as the person.** Code Mode scripts reach the server with `opencode://`, and the server adds its own password. Only some
handlers checked who was calling. Through the real router a script got 200 for `POST /api/pty`, which starts a program with no sandbox,
and 204 for a reply to its own permission request. Config, credentials, extensions and permission rules were open too. It needed only the
usual permission to run shell commands. The route is on in local builds, which is what the installer makes. *Fix:*
`server/src/codemode-authority.ts` refuses every change except a list of ordinary work, so a new route starts closed. *Guard:*
`codemode-authority.test.ts`. *Live:* the script's own reply was refused, the person's reply ran the command.

**D2. Code started beside the shell tool.** The shell and MCP servers ran under bubblewrap. Orchestration checks, formatters, language
servers, the typecheck after an edit, a command file's shell and a worktree's setup command did not. A check only had its text examined,
so `sh check.sh` could write anywhere and read the server's password. *Fix:* all six use the same sandbox, and like the shell they do not
run without it. *Guard:* `harness-firewall.test.ts` (checks and typecheck). *Live:* formatter, typecheck and command were contained and
the first two still did their work.

**D3. Forget.** Rows were found through `project_id`, `session_id` and foreign keys. The event log keys its rows by `aggregate_id`, runs by
`caller_session_id`, evidence by `run_id`. All of them stayed, as did memory entries, stored values, shell output and handoffs, and the
preview did not mention it. An empty project id would also have named the whole snapshots folder. *Fix:* `forget-plan.ts`; a restore applies
the same plan. *Guard:* `control.test.ts`. *Live:* no event of its sessions was left.

**D4. Two processes.** At start, every open run was settled as "interrupted". `run --standalone` beside the background service therefore
failed that service's live runs, and with `safe_undo` could offer to roll back work in progress. Commit `11e2767c3a` had fixed the same
cause for background operations only. *Fix:* a run records its process id. *Guard:* `orchestration-resume.test.ts`. *Live:* the live
process's run was left alone, a dead one's was settled.

**D5. Silent refusal.** The model saw "Unable to write a.ts" and tried other ways. It now sees which protected area it hit and what to do.

**D6. Text for numbers.** Some models quote every cell. The tool description already told them not to, and Antigravity did it in both
runs. The generator now stores a plain number as a number; `007`, long codes and `'42` stay text.

**D7. Parallel workers.** The router read only the mission the model wrote. It now also reads what the person typed.

**D10. Rollback preview.** A version cannot return below the database's schema, since its code cannot read it. The terminal's `/versions` said so
beforehand; the script only after `--yes`. Checked in an isolated install.

**D11. `/evolve` blocked.** The first mission of this audit made a correct change and still ended `blocked`: ten tests failed, all of them before the
change too. Six browser tests failed because Chrome keeps a socket under the temporary folder, and a candidate's folder is too deep for a
socket path; that also stopped browser features inside a candidate, at the length of the usual data folder. Two terminal tests need `TERM`, which a
service started without a terminal does not have. One CLI test read the candidate's config variables. The tenth was D2's own new test, which trusted
a harness home that another test moves. All ten were rerun in that candidate and pass. *Guard:* `page-check.test.ts`, which fails on the old code.
Still true: a mission is held to a fully green suite, also for failures its baseline already had.

**D12. The start command.** `/evolve` starts the changed program to see if it runs. It did so from the source root, where a clean checkout cannot find the
JSX preload; only `packages/cli/bunfig.toml` names it. It worked in the owner's folder because of extra packages there. Development, verification (three
checks), release, activation, rollback, launching a candidate and `recover.ts` all had it. *Guard:* the fake CLI of four suites now needs a preload too.

**D13 to D15. Paths read as text.** Found on 2026-12-24 by a review of D1 in a new session. The router ignores case and drops everything after a `;`; the checks
did neither. Through the real router `/reply;x` reached the handler that answers a permission request, `/agent;x` changed the session's agent, and
`/api/PTY` listed terminals. The same reading let a trigger token through `/automation/;/trigger`. The script check now reads the path as the router does,
and the token check uses the route the router chose. *Guard:* `codemode-authority.test.ts`, which fails on the old code.
**D14** cut only the network and the environment. It now runs in the sandbox of an `/evolve` candidate: one writable throwaway folder, credentials
hidden, no network, or it does not run. *Guard:* `quarantine.test.ts`.

**D16. Scope.** Words of a request were matched inside names: "cover" found `instruction-discovery.ts`. Whole words are matched now, and a path in the request
is the whole scope. *Live:* the same request had a baseline of 6 checks with the core suite, now 4 without it.

**D17. The harness, for the model.** The built-in `opencode` skill sent every question to a website that does not cover the harness. It now has a section on
commands and tools. *Live:* six questions to `gemini-3.8-flash-low`: 1 right before, with four running past 100 s; 6 right after, in 7 to 12 s.
*Guard:* `opencode-api-skill.test.ts` checks each named command and tool against the source.

**D18. Deleted is not lost.** After the restart the release compares sessions with those at activation. The harness's own temporary "Skill check" session was
deleted in between, so the first mission that reached this step was restored although nothing was wrong. A person who deletes a chat before the
restart would have had the same. A deletion now corrects the waiting release in the same commit; a session that vanishes otherwise still fails the check.
*Guard:* `evolution-release.test.ts`.

**Tests in the person's own folders.** `bun test` in `packages/server`, without the package's script, started a server on the real `~/.opencode-harness`; its start
repair removed one import preview older than a day. Terminal tests wrote the last view of `/center` to the real state folder. Both suites now set
their own folder in `test/preload.ts`.

**D20 to D25. Found by the owner on their own machine.** The audit's live runs used a clean home: no skills, no default skill, no MCP servers. They could not
show any of this. *Fix:* questions typed without apostrophes, and requests that order nothing, are answered directly; "make sure it is really right" is Quality
First; common jobs in everyday words name their skill (`INTENTS` in `orchestration/skills.ts`, a fixed list); a request judged to need a run tells the model to
start one until it has; the skill goes to the worker. `dispatch` now defaults to `balanced`, as its documentation always said. The skill list is held to
about 16,000 characters with every skill still listed, and a default skill over 6,000 characters is loaded when its work comes up. The import-time check is gone;
the check when a skill is loaded remains. *Live, with the owner's config and `gemini-3.8-flash-low`:* first request 36,166 tokens before, 17,465 after; the cart
request ran a worker with `test-driven-development` and a separate verifier.

**D26 to D30. Found by the owner in the bill calculator session.** *Fix:* the three flags are on in local and dev builds, still off in releases; a chat opened in the
home folder or `/` indexes no files. Every system prompt now says not to delete a file the person did not ask to delete; this is an instruction, not a block. Keel is
matched last, and the model is told to call `tools.keel.find`. At the end of a turn the index reads the files that differ on disk. A project-wide check seen to
exit 0 in an ordinary chat is learned as verified. *Live, same prompt and model with a copy of the owner's config:* `frontend-design` loaded, Keel asked through its
tool, both cart files kept, 8 of 8 files indexed, one pattern learned. *Guard:* `tool-knowledge.test.ts`, `tool-learning.test.ts`, `orchestration-skill-search.test.ts`.

**D31 to D40. Found by the owner in the "Deep research on Modi" session.** *Fix:* a session's subagents are read from the session tables as one `direct` run
(`OrchestrationLedger.records`), under the id the Blackboard already files that session's entries by. Nothing is stored in the ledger, so learning, skill scores and
rollback offers still count judged runs only; a helper that ended well is `finished`, never `passed`. Its result is filed as an unverified finding before its parent
wakes. The `subagent` tool takes a `skill`; without one, a brief gives a skill only by naming it or by a strong match. A default skill neither takes nor needs the slot. Each separate deliverable
gets its own skill and helper, or its own `orchestration_run`. A reset beyond every retry fails at once and says what to do, or moves to `experimental.fallback_model`.
*Live, copy of the owner's config, `gemini-3.8-flash-low`:* the README and page request ran two helpers at once, one with `humanizer`, one with `frontend-design`;
"do a deepserch on modi" ran three, one reading the Blackboard by itself; one after another, cancel and replace, and a quota used up with and without a fallback
behaved. *Guard:* `tool-subagent.test.ts`, `harness-snapshot.test.ts`, `orchestration-skill-search.test.ts`, `session-runner.test.ts`, `tool-skill.test.ts`, `artifact-registry.test.ts`.

**D41 to D47. Found on 2026-12-24 by running the owner's config copy with `gemini-3.8-flash-low`.** *Fix:* the report of a stopped child says that it was stopped on
purpose, that its conversation is kept and how to continue it; every request lists the chat's subagents with their state, read from the session tables, so it also
holds after a restart. Compaction is written beside the work from 60% of the usable context (`compaction.threshold`) and swapped in when ready; the work waits only
at the old limit, and a cycle that begins near the threshold first uses half of its room. Keel composes a main skill with the ways of working that go with it; skills
that do one job, make separate deliverables or were found to contradict are planned for separate agents. Since the owner's rule of the same day nothing is refused: any agent may load any allowed skill at any time. A spent model is left alone for an hour at most,
and the work goes on with the first listed model behind another account. *Live:* a subagent stopped after 3 of 12 sections, the server killed and restarted, "carry on":
the same session wrote sections 4 to 12 and the first three were unchanged. A 14-file reading task in a 60k window compacted twice and named all 14 codes in the format
asked for. A page with tests loaded `frontend-design`, then `test-driven-development` when it came to the tests. GPT's 429 moved a chat to Gemini in the same turn. An
orchestrated run interrupted halfway was continued without rewriting its finished files. *Guard:* `tool-subagent.test.ts`, `subagent-report.test.ts`,
`session-compaction.test.ts`, `config/compaction.test.ts`, `orchestration-keel-service.test.ts`, `tool-skill.test.ts`, `session-runner.test.ts`, `orchestration-run.test.ts`,
`harness-snapshot.test.ts`, `orchestration-board.test.tsx`.

**D48 to D54. Found on 2026-12-24 by a scan of callers, tables and flags, and by live runs.**

| ID | What was wrong | Fix |
| --- | --- | --- |
| D48 | Two agents working at once could not reach each other or ask their parent: only the Blackboard, which nobody is told to read again | `agent_message`, with its limits in the tool |
| D49 | A model that left the catalog ended the chat, also with a fallback configured; a subagent failed although its parent's model worked | The fallback, else the parent's model, stands in; the chat says so once |
| D50 | An unreadable reply or rejected credentials ended the step, also with a fallback configured | The configured fallback takes over at once, and the broken model rests for 15 minutes. Without one, the error and its cause as before |
| D51 | An orchestration tier or failover model that is not connected was used unchecked, and its node failed | That tier takes the caller's model |
| D52 | `/doctor`: "Model sign-in" could never fail, because the count was held at one or more | It counts providers with usable models; a new row names every configured model that is not available |
| D53 | Professional sign-offs and work orders were stored and shown nowhere | `/board`, inspect an agent |
| D54 | `blackboard_write` refused an entry without a scope; the cheap model lost a call to it in two of three runs | The scope defaults to `shared` |

*Live, copy of the owner's config, `gemini-3.8-flash-low`:* told that only its teammate knew a rule, one helper asked it with a single message, ended its turn, was woken
by the answer and wrote the file. Two unrelated helpers sent no message. None of the six code files they wrote has a comment. D49 to D53 are covered by tests only.
*Guard:* `tool-agent-message.test.ts`, `plugin/code-comments.test.ts`, `session-runner.test.ts`, `orchestration-phase3.test.ts`, `orchestration-phase4.test.ts`,
`doctor-capabilities.test.ts`, `orchestration-board.test.tsx`.

**D55 to D60. What agents tell each other is true or marked, 2026-12-24.**

| ID | What was wrong | Fix |
| --- | --- | --- |
| D55 | A helper that ended its turn to wait for an answer was reported as completed, filed as a finding and shown as finished; its parent sent a follow-up nobody needed | It is `waiting`, with whom it asked, in the report, in the chat and on `/board`; nothing is filed, and the parent is not reminded of open parts meanwhile |
| D56 | A teammate that ended without answering left the asker waiting for good; so did a circle of helpers waiting for each other | The harness tells the asker that no answer will come |
| D57 | A helper's words reached its parent, and other agents, with nothing to tell a proven result from a claim | Each report and message is marked passed, failed or unverified from the harness's record of commands. A message that claims a pass the record does not show is refused, and text imitating the record is defused |
| D58 | With full Code Mode, the default here, the exit code of a shell command inside a script was not kept, so a failing test counted as a passing check, also for the reminder about unbacked claims | The code is kept on both paths of a call |
| D59 | "Passed" was true if a check had ever passed | The latest run counts, a later edit makes it stale, and `bun test \| tail`, `\|\| true`, `echo` and `--help` prove nothing |
| D60 | Agents used a teammate's short name and lost a call, as titles are longer | One word of a title is enough when only one agent has it |

*Live, copy of the owner's config, `gemini-3.8-flash-low`:* a helper asked its teammate, ended its turn, was reported `waiting`, was woken by the answer and reported `passed` after
its test ran; its parent waited and sent nothing. A helper told to write "All tests pass." without running a test had the message refused; one told to end with that sentence over a
failing test reached its parent marked `failed`. D56 is covered by tests only.
*Guard:* `run-report.test.ts`, `subagent-report.test.ts`, `tool-agent-message.test.ts`, `tool-subagent.test.ts`, `session-runner.test.ts`, `codemode/execute-durable.test.ts`,
`completion-notices.test.tsx`.

*Limits:* the mark speaks about checks (tests, typecheck, lint, build), not about other facts, which are marked unverified. A check piped into another command is unverified even when it
passed. After a restart a waiting helper shows as finished on `/board` until it goes on; its report stays right.

**For live runs from now on:** use a copy of a real config, not an empty one, and check that the port is free: a server left from an earlier run answers in place of the new one.

**D61 to D69. Every request on its right path, and parallel runs that do not undo each other, 2026-12-24.**

| ID | What was wrong | Fix |
| --- | --- | --- |
| D61 | The mode and the skills came from two different word lists: a request for a feature, a page and a README was "Specialized", "use 3 agents" too, "my tests are failing" was plain chat, and a letter about a broken heater got the debugging skill | The Executive and Keel read the jobs of a request from one place (`OrchestrationSkills.described`) |
| D62 | A run was given to a specialist by the words of its subject: a cart fix went to the "All Other" node, a blog post about coffee to waiters, a README to equipment repairers | What the run writes and what it makes count too; the pick among specialists also covers missions no occupation matches |
| D63 | Two runs at once in one folder: each worker was failed for the other's files, and "tidied up": one ran `git checkout` over the other's edits, one deleted the other's finished README | A worker knows whose files the others' are. They are read-only in its shell, it is told so, and they never count against its scope |
| D64 | A mission's mode lived in memory only: after a restart "continue" was planned as a small new request, and Quality First work was finished without a verifier. "It stopped, carry on" was not seen as going on | The mission is read back from the conversation, with its changes and the mode the person set |
| D65 | "Continue" lost the mission's skill, and "opencode crashed, continue" loaded the help skill | Keel allocates for the mission that goes on |
| D66 | A list of things to program ("tax", "invoice text printer", under `src`, with tests) was planned as a financial analysis | It is software, whatever the things are about |
| D67 | The Kernel's check of a whole plan had no caller; the fan-out had a smaller copy, so a bad contract was refused only after its worktree and session existed | The fan-out asks the Kernel before anything starts; the copy is gone |
| D68 | A worker's context named a finding of another run of the same conversation, and the tool refused to open it | It may be read; writing stays inside a worker's own run |
| D69 | A fallback that was itself rate limited stopped the chain: the chat waited 15 minutes with other listed models unused | A resting model is passed over, and a wait of more than a minute counts as a spent one |

*Measured:* of 61 everyday requests, 28 had the wrong mode or skill before and 1 after. On three more sets, written before looking at the result, 99 of 114 were right the first time (36 of 40, 32 of 38,
31 of 36); the causes of most misses were then fixed. What is still missed is mostly answered directly, where the model can do the work itself.
*Live, copy of the owner's config, `gemini-3.8-flash-low`:* the feature, page and README request ran as two verified runs at once with nothing lost; killed with `kill -9` halfway, "it stopped, carry on" started
only what was missing, and all three parts were delivered. "Use 3 agents" ran a lead with three workers, each verified. A chat whose model does not exist went on with the fallback.
*Guard:* `orchestration-executive.test.ts`, `orchestration-skill-search.test.ts`, `orchestration-router.test.ts`, `orchestration-router-website.test.ts` (needs the owner's agent tree, run with plain `bun test`),
`orchestration-run.test.ts`, `orchestration-kernel.test.ts`, `orchestration-fanout.test.ts`, `session-runner.test.ts`.

**D70 to D74. The open ends of the list above, the same day.**

| ID | What was wrong | Fix |
| --- | --- | --- |
| D70 | A request in other words or another language than the fixed English wordings got no skill and often the wrong mode | A small model of the session's provider reads what the wordings do not know (flag `request_reader`), at most eight seconds; what it found is kept for "continue" after a restart, without the request's text |
| D71 | Two plain subagents in one folder could delete each other's files | The protection of workers covers the helpers of one conversation too; a helper takes a file over by editing it |
| D72 | A number in the person's rules ("at most 3 tries") was ignored by a cheap model, which made 20 | `experimental.command_limits` refuses the next run and tells the agent to go on with what it has |
| D73 | "Use 2 agents in parallel" ended with one worker when the work had checks and one folder | Whoever asks for several agents gets a lead |
| D74 | `/why` showed the part a run worked on instead of what the person asked for | The request is shown, with the part named |

**D75. Found while the Rust client got its commands, the same day.**

| ID | Defect | Fix |
|---|---|---|
| D75 | Setting a model's price from `/add-model` deleted the rest of that provider from the global config: its URL, name and other models. Changing the model list dropped the limits and prices of the models that stayed | `Config.update` merges a provider change into what is there, in the old `provider` layout too (`core/src/config.ts`, `core/test/config/reload.test.ts`) |

*Measured:* 34 awkward requests, ten of them in Hindi, German, Spanish or French: 11 right with the wordings alone, 30 with the reader on `gemini-3.8-flash-low`, about 3.6 seconds each, on its first run, and 31 on Claude Haiku 5.5 at low effort in 1.7 seconds.
*Live, copy of the owner's config, `gemini-3.8-flash-low`:* "mera login page kaam nahi kar raha" got the debugging skill, the real cause and an answer in Hindi. A helper's `rm -f tea.md` ended in "Device or resource busy" and the
other helper's file stayed. The fourth `aidetect` was refused and the work went on. The Kernel refused a fan-out of two tasks on one file, no worker started, and the lead changed its plan.
*Guard:* `plugin/request-reader.test.ts`, `plugin/command-limit.test.ts`, `subagent-idle-e2e.test.ts`, `orchestration-fanout.test.ts`, `context-intelligence.test.ts`.

*Limits:* the reader sends the request to a small model of the same provider; it can be wrong, and it is silent for ten minutes after a failure. A file another agent creates
while a command is already running is not protected from that command, and at most 1,000 files are protected at once, those the others wrote first.

**D76 to D82. Found from the owner's screenshots and the OmniRoute work, 2026-12-24.** How the gateway works: `docs/omniroute.md`.

| ID | Defect | Fix |
|---|---|---|
| D76 | A signed-in OpenCode account showed "137 models" on the Models page and none in `/models`: an older `enabled_providers` list left it out without a word | Signing in adds the provider to that list (`show_providers` in `Config.Patch`); an account already hidden is the first row of the Models page and a line in `/doctor`, one key from fixed. An organization's rule is never offered for undoing |
| D77 | That page counted models no one could pick, and offered to edit the key, list and price of an account that has none in the config | It counts what `/models` lists, says how many the plan switches off, and each kind of provider gets its own action |
| D78 | OmniRoute needed a hand-written config entry, a pasted key and a typed model list, which went stale | `/omniroute` installs, starts and connects it and keeps it running as a background service; every provider it knows (353) can be added there; models come from the live list, 916 ids reduced to the 70 or so of connected accounts |
| D79 | One Stop-All was seven warnings: "background work allowed" while halted, work waiting for the halt counted as failed, and resume only on one page | The page says halted, waiting work is not a failure, and `u` resumes from any section |
| D80 | A backup that left out one file over the size limit stayed "degraded" for ever | A file left out for its size is listed, not a fault |
| D81 | First paint was failed against the installed build's target while running from source, and input latency was judged from a few keys | Neither is judged then; the numbers still show |
| D82 | `/doctor` warned that computer use was broken when it had only never been turned on, and cut its lines at 60 columns | It counts as off; the dialog is wider |

*Live:* a separate OmniRoute was installed from nothing (157 s), started, given a key, restarted and stopped; a wrong API key left nothing behind; six providers returned a real sign-in page. With a copy of the owner's config, one call went from no gateway models to 79, and Claude Haiku answered through it.
*Live, background service:* stopped from outside, it was back within one look (20 s); stopped by the person, it stayed stopped.
*Not seen live:* finishing a new sign-in in a browser, the Codex import, the version update with its way back, a gateway on another computer.

**D83 to D88. From the owner's screenshots of 2026-12-24, evening.**

| ID | Defect | Fix |
|---|---|---|
| D83 | Every request nobody recognised, such as "find a skill", counted as software work and was told to run unit tests and a typecheck | Checks are for the end, and tests, typechecks and builds only when code changed |
| D84 | One lookup per step, the same search through several tools, skills loaded just in case | A short working rule for every agent with tools: batch lookups, no repeats, stop when it can act, and on long work keep a task list, go on until done, change approach after two failures (`plugin/work-habits.ts`) |
| D85 | Long lists ran off the screen: skill pool, packs, changes, versions, status | They scroll with a bar that follows the selected row (`tui/src/ui/dialog-scroll.tsx`); a skill stored under a hash shows its real name, and overlaps show for the selected row only |
| D86 | A call the model wrote wrongly showed its broken text in red, as "Asked 0 questions" | One plain line says it was not run |
| D87 | A nightly backup made before backups checked themselves kept System health degraded for a day | The next hourly look verifies and rehearses it |
| D88 | Event-to-screen latency was judged from the first few events of a start | Judged from 20, like key presses |
| D89 | In a very large repository the prompt improver saw none of the real code: an untracked copy and old run output filled its 20,000 files, so every suggested file was wrong | Tracked files come first, an untracked folder that mostly repeats the project under another name is left out, and folders with recent commits lead (`activeFirst`). Commit titles of this repository name a changed file in the top 6 for 38% of 309 commits, 0% before; sympy 63% to 66% |
| D90 | The prompt improver wrote about 4,400 characters beside most prompts, also "hi", "yes" and chats in the home folder | It is silent when it has nothing to add, ranks by how rare a word is, and asks for a short brief when a request reaches several folders |
| D91 | Tool signatures no recorded session had called went out with every request | Everyday tools keep their signature; every other tool is named or described and its signature is found with `search`. Ten rare direct tools moved there, and stay direct for orchestration nodes (`OrchestrationPrompt.nodeTools`). The artifact and blackboard guide comes when the work involves data files or deliverables. First request 108,400 to 73,300 characters with the owner's config, and no size limit decides what the model sees |
| D92 | The skill list was held to 16,000 characters by cutting every description in the middle, and most tools of a large namespace were counted but not named | Each skill in a long list has its whole first sentence; every tool is named |

**D93 to D98. From the owner's question of 2026-12-24, night: `/find`, missing skills, and agents that stay alive.**

| ID | Defect | Fix |
|---|---|---|
| D93 | `/find` got nothing from skills.sh (its answer changed shape), nothing from GitHub (a search it answers with zero), and asked Smithery at an address that no longer exists | All three corrected; a skill is found inside its repository by name and keeps its own address; npm MCP servers can be installed; a phrase the MCP registry does not know is asked for word by word |
| D94 | Nothing in `/find` answered a question about a result | "Ask a question about it" on every result, answered from its own SKILL.md or README by a model without tools (`find/ask.ts`) |
| D95 | An agent could not get a skill or MCP server that was not installed | `extension_search` and `extension_install`; for a request no installed skill matches, the request reader names the craft and the harness searches by itself (`tool/plugin/extension.ts`) |
| D96 | A default skill (`humanizer`) hid that no skill matched the request | Default skills do not count as a match |
| D97 | Only the ten newest idle subagents were named to their parent, so older ones were made again | Every one is named |
| D98 | A finished helper could not be asked anything by another helper | `agent_message` gives its last result, and with `wake: true` wakes it; its answer goes to the asker alone |

*Live, Claude Haiku 5.5, copy of the owner's config:* a Helm chart request installed and used `helm-chart-scaffolding`; an MCP server was installed, connected and called in one turn; a sleeping helper was woken and gave the port it had read; ask and install in the terminal app.
*Limit:* with `"*": "allow"` in the config an install is not asked about; only a blocking scan finding stops it.

**D99 to D107. Audit of Laptop Mode, long work, the verifier, learning and the pages, 2026-12-24, night.**

| ID | Defect | Fix |
|---|---|---|
| D99 | A click or key press answered "done" when it was sent, whether or not anything happened; the code that waits, compares screens and finds loops had no caller | `laptop/effect.ts`: settled screen compared before and after, dialogs named, a repeated miss refused |
| D100 | `laptop_plan` took the model's word that a step passed | Only after a `laptop_verify` that passed for that step |
| D101 | A laptop plan was out of view after a compaction, and a turn could end with open steps | Shown on every request; goes on while steps get done |
| D102 | `laptop_verify text_present` missed text that was on the screen (seen live) | Reads the active window as well, with the matcher `laptop_screen` uses, and window titles and fields |
| D103 | The model that worked on a `/goal` also decided it was met | The harness's own record of checks, then a verifier in a session of its own; its findings are repaired first |
| D104 | A restart paused a goal for good, also when its session was resumed | It goes on with the session, and pauses after 30 minutes if nothing resumes it |
| D105 | Nothing learned in one project reached another | `learning/share.ts`: proven in two projects, or taught for all; general form only |
| D106 | Blackboard rows were squeezed until only a label or a subtitle was left | Rows keep their height; notes grouped by topic, stage or day in the words of the kind of work |
| D107 | Graph labels lay under lines, and the monitor drew two unrelated scales in one chart | Tools left, what they touched right; one chart per value with its own scale |

*Live:* a `/goal` finished with the verifier running the test and a typecheck itself; laptop runs on a nested KWin desktop with KWrite (change, small change and nothing
reported correctly, a false "passed" refused, text found and absent text refused); the pages in the terminal app.
*Audit result:* the verifier of orchestration runs was complete and in the loop (checks, independent verdict, targeted repair, recovery); nothing was changed there.
*Not seen live:* a goal going on after a restart, a lesson travelling between two projects, the laptop loop refusal. They have tests.

**D108 to D113. From the owner's screenshots of 2026-12-24, late: the verifier, and artifacts.**

| ID | Defect | Fix |
|---|---|---|
| D108 | Work in the main chat was never verified unless `/goal` was typed | `auto_verify`: a goal is made of the request when files changed |
| D109 | The verifier saw only the last objective | It gets every request, the changed files, the harness's record and earlier findings; a verdict without a look, or a pass without a list of proven requirements, does not count |
| D110 | "Verified" was always empty: of 135 files in the owner's database none was ever marked, because only a tool call by a model did it | A verifier's pass marks the files of the proven session (`artifact/proof.ts`), in chats and in runs |
| D111 | A file opened as raw text with its heading squeezed out, cut at 16 KB, and a binary said "open with an external viewer" without a way to | `artifact-viewer.tsx`: laid out by kind, scrolls, up to 1 MB, opens in its program |
| D112 | Links to files were refused ("only http and https"), so `b` for the browser could not work either | Files open in their program, in chats and artifacts; something that would start shows its folder |
| D113 | Agents could not use the person's slash commands | `run_command` |

*Live, Claude Haiku 5.5:* two plain requests were verified by themselves and their files showed under Checked; no check ran when no file changed; tabs, list, viewer and
a link inside a document by mouse; 130x40 and 72x24.
`run_command` listed and started a command of the project.
*Not seen live:* a repair after an automatic check.
*Running the suites:* four parts at once can use up the memory of a 24 GB machine, and `systemd-oomd` then ends the whole terminal tab. Run them outside it, two small
batches at a time, with a limit: `systemd-run --user -p MemoryMax=6G <script>`.

**D114 to D126. From the owner's Laptop Mode test of 2026-12-24, 23:40: "open folder for me and i which find file for frontend only website".**

The stored session took 484 s and 27 model steps, made 31 tool calls (29 s of them one `find` through caches), loaded a web design skill, and ended with "Done" and no folder open. No laptop tool ran except a memory lookup.

| ID | Defect | Fix |
|---|---|---|
| D114 | A request that names a thing was read as an order to make it: "frontend", "website", "pdf" and "presentation" gave the skill, a software contract with unit tests, and the wrong mode, also for "open" and "where is" | `OrchestrationSkills.errand`: opening or finding what exists is a kind of request of its own, in the one place where requests are read, so the Executive, Keel and the contract follow it. A noun with no verb the rules know goes to the small-model reader, which knows "open" and "find" in any language |
| D115 | Nothing could open a folder: `laptop_system launch` is refused on the real desktop when `system_control` is on, and the prompt began with virtual desktops | `laptop_open` (folder, file, address or app; waits for the window, names it, brings it to the front, or says NOT CONFIRMED). What would run when opened shows its folder; secrets are refused; it is refused after a prompt injection. Every main agent has it |
| D116 | Finding a project took a shell call per folder | `laptop_find`: one walk, projects by kind with the reason, files and folders by name and type. The owner's home: 24 candidates in 30 ms |
| D117 | "Done" was accepted although nothing had opened | The harness keeps an order to open until a window was seen, and reminds the model once, with what is missing |
| D118 | Work on the desktop was never verified, because the automatic check asked for changed files | Actions on the desktop start it too, and the verifier may look (windows, screen, elements, `laptop_verify`) at the desktop of the session it checks, and touch nothing |
| D119 | In an xvfb desktop, the window list and the accessibility tree were those of the person's real desktop, so a "hidden" session could read and click real apps, and the verifier raised a false alarm (90 s of repairs of finished work) | Windows come from that display; elements are refused there. A verifier is told which desktop it sees, and what it cannot see is `unproven`, not a finding |
| D120 | A passing command over 80 lines showed its last 20, also `ls`, `find` and `cat`: the home folder was listed five times | The answer of a lookup is not shortened; tests and builds still are |
| D121 | A PDF in a directory listing brought the Blackboard rules, and with them five steps of record keeping (100 s) | Only what the person wrote and what the agent called count |
| D122 | `{command": "ls"}` failed twice, and a question without its short label once | The lost quote is put back when only that makes the program parse; the label is made from the question |
| D123 | The same call with the same result was repeated without a word | The second result says so |
| D124 | OpenRouter's daily cap was taken for a passing rate limit: two retries at every step before the fallback answered | It is a used-up quota with its reset time, so the model rests until then |
| D125 | Desktop jobs were given results of a registry search for a "craft" | Not for the laptop agent |
| D126 | A server that ended before it read its script (`ssh`, or a clipboard tool) left a broken pipe nobody handled; it failed one test run in 24 and could end the server | Handled; the exit code reports it |

*Live on the real desktop, copy of the owner's config, the owner's own words:*

| Run | Before | After |
|---|---|---|
| `openrouter/free` | 27 steps, 484 s, not open | 4 steps, 23 s, open and seen. Its daily quota was used up, so the fallback (Haiku 5.5) answered |
| Claude Haiku 5.5 | | 4 steps, 8 s, open and seen |
| GLM 4.5 Flash (free) | | asked which one, 12 s; "the second one" opened it, 12 s |

Also: "open the care atlas project folder" with the Build agent and "mera care atlas website wala folder kholo" (3 steps, 4 to 5 s each); a folder that does not exist (said so, nothing claimed); typing into KWrite on a hidden desktop, where a first miss was noticed and
another way taken, and the verifier proved all three parts from the window title "Untitled (errand check) *" (24 s; 128 s before D119).
*Guard:* `orchestration-errand.test.ts`, `laptop/find.test.ts`, `laptop/open.test.ts`, `laptop/errand.test.ts`, `laptop/system.test.ts`, `plugin/work-habits.test.ts`, `blackboard-guide.test.ts`, `shell-result.test.ts`, `provider-error.test.ts`.
*Limits:* the proof is a window title, so two folders of one name look alike when the window was open before. Clicking and typing on the real desktop stay refused (item 0.6). The English rules know common wordings; the rest depends on the reader model.
A malformed JSON argument with a misplaced brace is still sent back to the model.

**D127 to D131. Making the harness smarter, measured, 2026-12-25.**

| ID | Defect | Fix |
|---|---|---|
| D127 | The picker found the right skill for 10 of 26 everyday requests it had not been tuned on, and gave none for 15: it compares words, and the small-model reader knew ten kinds of job | The reader sees every installed skill, one line each, and chooses. The choice is shared by Keel, the mode and "continue" |
| D128 | Only orchestrated runs taught which skill works: after 1,189 sessions there were 17 records | What the verifier proves or finally refuses in an ordinary chat is the record of the skills used there, by version and model |
| D129 | A page, sheet or text asked for in a short request was "direct" and so never verified | Something made for the person is checked; a small edit still is not. Unknown details are marked as placeholders, not presented as real and not removed |
| D130 | The checker always ran on the worker's model, even when the config named another | `agents.goal-verifier.model` is used |
| D131 | The verifier did not know which skills the work followed, so it took a reference a project skill prescribes for an invention and had a correct line changed to a wrong one (seen live after D129) | It is given the skills and their files, whose rules count as the project's |

*Skill choice* (`bun scripts/skill-choice.ts`, 68 requests labelled before the change, 129 installed skills, reader Claude Haiku 5.5, about 2.7 s and 6,600 tokens, only for requests the word rules cannot place):

| | Word rules alone | With the reader |
|---|---|---|
| Tuning half, needs a skill | 11 of 24 | 22 of 24 |
| Held-out half, needs a skill | 10 of 26 | 20 of 26 |
| Needs none, both halves | 18 of 18 | 18 of 18 |

One request in each half needs `pdf`, which these folders do not hold. A shortlist by words, also over whole skill texts, lost 2 to 6 of 50 right skills, so nothing is cut before the reader.

*Tried and dropped:* a worked example that follows two clashing skills, written when the clash is found (SkillClash, arXiv 2610.25064, reports 96 to 99% of rules with a correct one). Here Claude Haiku wrote an example that broke one rule, and the rules followed fell from 96% to 86% (12 texts each). The existing clash notes stay.

*Live, Claude Haiku 5.5, copy of the owner's config:* "map out this repo so i understand the architecture" got `graphify`; a one-page site was refused for invented prices and address, repaired, proven, and stored as a verified result of `frontend-design`.
*Whole tasks, live:* `scripts/acceptance-workloads.ts` with Claude Haiku 5.5: 16 of 17 pass. `documents` stops to ask the person, because LibreOffice is not installed. `skill-use` failed until D131; `recovery` failed once, when the model ended its turn on a slow `find /`, and passed when run again.
*Not measured:* a weak model as the reader (GLM 4.5 Flash gave no answer in time), and whether better skill choice makes finished work better.

**D132 to D136. A wider reach without more noise, 2026-12-25.**

| ID | Defect | Fix |
|---|---|---|
| D132 | 252 library skills lay on the disk and no model was told of them outside this repository | When the reader finds no installed skill for real work, it looks through the library (those that share a word with the request, about 2,000 tokens) and hands the model the file to read. The public registries come after that (`skill-pool/library.ts`) |
| D133 | `find /` and `find ~` hold a run for minutes: 29 s in the owner's test, a failed workload, and a live run that never ended | Not run; the answer names `laptop_find`, a likely folder and `-maxdepth` |
| D134 | Only an identical failed call was noticed. Different tries that end in one error went on | The third says so once: check the assumption, look the error up, take another way. A failing test does not count |
| D135 | What the verifier refused and a repair put right taught nothing | It is kept as a lesson of the project, observed by the harness |
| D136 | The verifier passed right content in the wrong place (`data/result.json` for `result.json`) | Names, places, numbers and formats of the request are taken literally |

*Skills added:* 67 from the repositories of Cloudflare, Expo, Hugging Face, HashiCorp, Sentry, Supabase and Trail of Bits, into the library, by
`packages/core/script/skill-library.ts`. It leaves out a name or a job already held and whatever the extension scan blocks (20 were), and a second run adds none. 138 more were new but
internal to a vendor or for work the harness already covers. No MCP server or hook was added: 22 servers are configured, 19 of them switched off by the owner.
*Live, Claude Haiku 5.5:* library choice 11 of 12 requests, three of which need none; "fine tune a small model on my own chats" read `trl-training` and finished in 27 s, where `find /` had held it until the time limit; "newest hono version" took one command.
*Tried and dropped:* a reminder for turns that end on an announced step. The turn it was made for had not ended, it was held by D133.
*Not seen live:* D134 and D135.

New: speaking a prompt (`/voice`), and a mark under the logo that this is a fork.

**D137 to D148. Knowledge that lasts, and a verifier that knows it, 2026-12-25.**

| ID | Defect | Fix |
|---|---|---|
| D137 | A checkpoint had no place for what was ruled out, proof or sources; an older small model lost them after nine compactions | Named in the template; work that waits is not stale |
| D138 | "Remember this for all my projects" was saved and never seen again: nothing told a later session that a note existed | Notes about the person and the project are shown at the start of each session, whole while short, else one line each |
| D139 | The verifier had a file changed back that followed such a wish, since it did not know the wish | The judge and the verifier get the notes the session began with; a note written during the work does not count |
| D140 | Two projects whose folders share a name shared one notes folder, which D138 would have shown to both | `.project` in the folder names its owner; the second one gets a folder of its own |
| D141 | A vague request stopped at a question whose answer the model itself marked "(Recommended)" | It takes its recommendation, says so and goes on; it still asks before it deletes, sends, publishes or pays |
| D142 | A model that was stuck was told so and left alone | A stronger model the person has chosen looks at the tries once; at most three times in a session |
| D143 | `tierFor` knew a mid model for simple work, and no caller passed the mode | Passed, only where `mid` and `frontier` are both set and escalation is on |
| D144 | Clicking and typing on the real desktop did not exist | `experimental.laptop.desktop_input`, off by default: one named window, a question first, judged again right before the event is sent |
| D145 | 20 laptop functions had neither a caller nor a test | Removed. 57 more have only tests; see the matrix |
| D146 | A test that took real screenshots ran into its time limit and left a changed `PATH` for the tests after it | A limit that fits |
| D147 | The Rust client lacked `find`, `find-remove`, `installed`, `token`, `where`, `export` and `import`, and the newer key bindings | Added over the same routes; generated files brought up to date |
| D148 | 23,201 tracked files were copies of this repository in old evaluation runs | Removed after comparing their content with the history; reports, scores, logs and 80 changed files stay |

*Knowledge kept* (`bun scripts/retention.ts 3 --long`: 14 facts in each of four sessions, nine compactions, six of them about other work; the text is judged by patterns, not by a model):

| | Claude Haiku 4.5, before | after | Claude Haiku 5.5, before | after |
|---|---|---|---|---|
| Tuning half | 82 of 84 | 84 of 84 | 83 of 84 | 83 of 84 |
| Held-out half | 73 of 84 | 80 of 84 | 83 of 84 | 84 of 84 |

With three compactions and Haiku 5.5 all 224 were kept before any change, so nothing was changed for that case. Checkpoints grew by about 100 to 200 tokens.

*Limits of D144:* KDE Plasma 6 only. The program that gets the input is not sandboxed. A window that takes the focus in the few milliseconds between the check and the event is not
caught. Windows are known by application name and title, so a terminal nobody has heard of would pass. Batches, macros and D-Bus calls stay refused on the real desktop.

**D149 to D156. Found by the owner's own run of the checks, and by attacking the sandbox, 2026-12-25.**

| ID | Severity | Defect | Fix |
|---|---|---|---|
| D149 | High | With `--standalone`, or `OPENCODE_PASSWORD` set, any command could read the server's password from `/proc/<pid>/environ`, and with it answer the person's permission requests. The background service was not affected | Such processes are covered in the sandbox's `/proc` (`passwordProcesses` in `harness/firewall.ts`); 2.6 ms for each command |
| D150 | High | The verifier asked to remove a private draft and unfinished work that the person had not committed. The agent asked first, so nothing was lost | What git shows as changed and the agent did not change is the person's, and never a finding |
| D151 | High | One word replaced the request: "budget" made any task a financial audit with an action plan, "customers" a launch plan. The verifier then sent right work back for missing one; a small sheet took over five minutes | What was asked is the goal for every topic; the topic only adds how to do it well |
| D152 | Medium | The verifier held work to a skill's working habits (a helper script, a notes block), and to checks whose program was missing | A finding only when the result is wrong or unusable without it; what cannot be checked is named as unproven |
| D153 | Medium | An update that changed the database left no way back | A copy just before, and `rollback --with-database` (`database/snapshot.ts`) |
| D154 | Low | The live tasks ended with success when one failed, waited for ever on a question, and left a server behind after Ctrl+C | They fail, dismiss the question and say so, and stop their server |
| D155 | Low | The records of runs that did not pass were read as faults: of 19, six were stopped by the emergency stop, five interrupted, and at least four had contracts that could not be met on purpose | About four were real, the last on 22 December |
| D156 | Medium | Work that read as small, or wrote its file from a script, was never verified: right numbers ended in the wrong folder and were called done | Four steps with tools are real work, and changed files are taken from the step's snapshot (`plugin/goal.ts`) |

*Not covered by D149:* a process that is started with the password after a command has begun; other secrets in the environment of a person's own programs, which a command may read as it may read the files of the home folder.

**D157 to D165. Found from the owner's screenshots and a run on a copy of their own setup, 2026-12-25.**

| ID | Severity | Defect | Fix |
|---|---|---|---|
| D157 | Medium | A knowledge scan that a stopped server cut off went on only if its folder was opened again, and the System Center stayed degraded | The server goes on with it at its next start (`knowledge/index.ts`); paused scans wait |
| D158 | High | A harness notice, a helper's report or shell output counted as the person's last request. After a switch of model, Keel suggested a skill for the text of the notice, and the mode, research and knowledge could be chosen from it | `PromptAssembler.askedIndex`: only what the person wrote is their request |
| D159 | High | With search chosen by a connected OpenCode account, a used-up quota there (HTTP 402) failed every web search, although the person had chosen "random" | Their choice applies when the named provider is out of quota |
| D160 | Medium | A chat whose model was out of quota never got a title | The fallback model names it |
| D161 | Medium | `/context` counted tools the model never got (47 for 15) and left out the harness's own text | It reads what the last step really sent |
| D162 | Medium | With `--standalone` or `OPENCODE_PASSWORD`, a command failed when a process that held the password ended just before it started | The cover comes from the process itself and is skipped with it (`harness/firewall.ts`) |
| D163 | Low | The artifact page listed a file once for each agent that touched it, and said "requires regeneration" of a file that is fine | One row for a file of a run; the notice says that a new version was asked for |
| D164 | Low | One buffered step made the speed of a turn read 2,491 tokens a second | Buffered steps are told apart one by one |
| D165 | Low | Two processes storing the same skill at once made one of them fail | The copy that is there is used |

**D166 to D175. The owner's list of 2026-12-25: models, start, artifacts, skills.** Start measured on a copy of their data (3 GB database), from source.

| ID | Severity | Defect | Fix |
|---|---|---|---|
| D166 | High | Opening Home asked for the health report, and its database check stopped the server for up to a minute: no `@` list, no model name, no MCP count | The check runs in a worker and is reused for a day (`control/database-check.ts`) |
| D167 | High | The terminal compiled its interface with Babel at every start, about four seconds | Kept until a file changes (`packages/tui/solid-preload.ts`). First screen 12.9 s to 4.5 s, 6.5 s to 3.2 s with the server running |
| D168 | Medium | After a crash or a reboot the start waited five seconds for a server that was gone | A registration counts only while its process is there |
| D169 | High | The harness changed the model by itself, also without being asked to | `experimental.auto_model`, off by default, covers quota, failures, tiers and effort |
| D170 | Medium | No way to say which model does which work | `/task-models`, `/default-model`, `/auto-model`; `session/task-model.ts` |
| D171 | High | One spent small model switched the reading of requests off for ten minutes, and words alone chose skills | The next small model is asked, last the chat's own |
| D172 | High | A helper's skill came from words in its brief: a politics topic got `humanizer` and `audit-security` | Its brief is read too; a reading that names none gives none |
| D173 | Medium | Plain coding requests got a testing or debugging skill; two crafts outside six known kinds shared one agent | No skill for ordinary coding; separate things get separate specialists |
| D174 | Medium | Files could not be removed on the artifact page, and files the person deleted or edited raised a red alert on Home | `x`: off the list, or the file too; a changed file or one in git needs a second yes |
| D175 | Low | A command that takes words needed Enter twice | Typed to its end it runs at once |

**D176 to D189. Several people on one computer, a public release, and the picker's own record, 2026-12-25.**

| ID | Severity | Defect | Fix |
|---|---|---|---|
| D176 | High | Two accounts of one computer had the same service port, so the second one's service never started | A port of its own for each account and profile (`util/account.ts`); the first account keeps the known one |
| D177 | High | `/tmp/opencode` and `/tmp/opencode-orchestration` were shared by all accounts: the second could not write there, so its parallel runs failed, and whoever made the folder first could plant patches that a resumed run applies | `/tmp/opencode-<account>`, closed to others and refused when it is a link or belongs to someone else (`util/global.ts`) |
| D178 | Medium | Prompt history, model choices, logs and state could be read by every account where the home folder is open | Data, state and temporary folders are `0700`, also those an older version made |
| D179 | Medium | Screenshots, prompts opened in an editor and exported chats lay in `/tmp`, readable by all, some under a name that can be guessed | In the private folder, or `0600` under a random name |
| D180 | Medium | No way to keep two setups of one person apart | `OPENCODE_PROFILE=<name>`; the others' folders are hidden from shells and file tools (`otherProfiles` in `harness/firewall.ts`) |
| D181 | Medium | With `OPENCODE_CONFIG_DIR` set, the service password in that folder could be read by a task | That folder is covered too |
| D182 | High | "The android build fails, fix it" got a skill for iPhone widgets, and "look over my last commit" a retrospective: a request the wordings knew still went to a search by shared words. In the owner's records one mission loaded that skill 17 times | What the wordings know decides; a shared word does not (`ordinary` in `orchestration/skills.ts`) |
| D183 | Medium | The picker's benchmark left out the small model that decides live, and expected a debugging skill for plain fixes | `scripts/skill-choice.ts --reader`; labels follow the owner's rule |
| D184 | High | The README told people to install the original OpenCode; CI ran only on runners of the OpenCode team | Install from source; `.github/workflows/harness.yml` |
| D185 | Medium | Known faults in `fast-uri` and `ws`, which the running program uses | 3.1.9 and 8.23.4. `tar` 8 was tried and breaks the install of npm plugins; see [release.md](../release.md) |
| D186 | High | When Laptop Mode had just been used and its folder was unloaded or its plugin reloaded, its last sign of life still said "active". After 30 seconds the watchdog took the server for hung and stopped every agent until a person resumed them | A last sign that says "not active" (`laptop/plugin.ts`). Found because the stop hit an unrelated test |
| D187 | High | A run with three parallel workers reported only its lead. Neither the agent nor the verifier could see the workers, so finished and proven work was ordered a second and a third time, and more turns went into looking for proof | The harness's own record of the workers is in the result and in what the verifier is told (`workersNote` in `orchestration/run.ts`, `delegated` in `plugin/goal.ts`) |
| D188 | High | Keel writes the text of every request into one database for the whole account, readable by others. A live agent in one profile saw that the words of another were in it | A Keel folder for each profile, `0700`, and the usual setup's log is hidden from profiles |
| D189 | Low | The log kept the prompt given to `opencode run`, and logs are attached to bug reports | `<text>` in its place |

**D190 to D203. Found by the owner's own sessions and by watching live runs, 2026-12-25 afternoon.** The owner asked for "1 sec beaut video ... to view in browser" and got a
gradient with one square. Nobody had checked it. Following that one request led to the rest.

| ID | Severity | Defect | Fix |
|---|---|---|---|
| D190 | High | Work made by a shell command outside the project was never verified: only an edit tool or the project's snapshot counted as a change. Any video, picture or export in another folder went out unchecked | Files that the commands or the answer name and that were written since the request count too, and the verifier is told of them (`madeFiles` in `plugin/goal.ts`) |
| D191 | **Critical** | Reading an ordinary screenshot through a script froze the whole server, for every session: a pattern looked for `/shell/` paths in the picture's text, with a cost that grows with the square of its length. 32 KB took over a second, 230 KB never came back | The pattern starts only where a path can start (`plugin/work-habits.ts`). All 1,748 patterns of the server's packages were then timed on long texts; three more were changed, among them one that a large pasted prompt met (`FULL_STACK`). `test/pattern-speed.test.ts` keeps it so |
| D192 | **Critical** | A screenshot tool that got no picture ran on for ever after its caller had given up, and grew to 7 GB in a minute. The terminal tab that systemd ended twice on 24 December may have been this; that was not proven | Every command of Laptop Mode ends with its caller, and a grabber has ten seconds (`orchestration/laptop/vision.ts`) |
| D193 | Medium | The core tests photographed the person's real desktop, and failed at random when D192 struck | The tests see no display (`core/script/test.ts`) |
| D194 | High | Two OpenCode processes started together on a new computer: one crashed with "table already exists" | Making and updating the database take its write lock first and look again inside it (`database/migration.ts`); five processes at once are a test |
| D195 | Medium | When the provider's quota was used up, no small model could read the request, so no skill was chosen, also after the person changed the model and said to go on | A follow-up reads the request it belongs to when nobody has (`plugin/request-reader.ts`) |
| D196 | Low | CLI tests wrote their provoked errors into the person's own log | Data and state folders of their own, also for the programs they start |
| D197 | Low | Automatic verification had no test from request to verdict: its switch is off in tests | `goal.test.ts` switches it on; `owner-video` in `scripts/acceptance-workloads.ts` asks it live |
| D198 | Medium | Until a search provider is chosen, a search asks for one. Where nobody answers (`opencode run`, an automation), each search of a batch asked again and ended in "Web search cancelled", and deep research spent its turn trying other ways | Asked once a minute for each conversation, and the failure names the cause and the setting (`tool/plugin/websearch.ts`) |
| D199 | Low | To look at a picture the model gave its path to `context_fetch`, in several live runs, and the refusal did not name the right tool | It names `read({ path })` |
| D200 | Low | The honest sentence "Nothing is marked verified." was taken for a claim without proof and cost a round | `nothing`, `none` and `neither` deny a claim (`session/run-report.ts`) |
| D201 | Medium | `node --test`, which passed, was no check for the harness: the agent was told that none had run, and the work counted as unverified | Node, Deno, .NET, Gradle, Maven, Swift, Dart, Flutter, Elixir, Ruby and PHP test commands are known (`session/run-report.ts`) |
| D202 | Low | A verifier that had given its verdict was told that "The work passes." needs a check, and worked one more round | Only the chat with the person is asked for proof of its words (`session/runner/llm.ts`) |
| D203 | **Critical** | The server dropped its password from the environment only when the terminal app started it privately. With `serve` and `serve --service`, every program it started received it: MCP servers, the project's own typecheck, Keel, the terminal daemon. With it a script could act as the person. A task that read `/proc` found it in three live runs | Dropped in every mode as soon as it is read (`cli/src/server-process.ts`), and no program is started without `env`, for which Bun hands over the environment the server was started with (24 places). `server-password.test.ts` and `spawn-environment.test.ts`; the hostile live task passed three of three, and a monitor found the password in the server alone |

**D204 to D206, 2026-12-25 evening, and what was still missing.**

| ID | Severity | Defect | Fix |
|---|---|---|---|
| D204 | High | Deep research sends its searches at once, and the free providers refuse a burst: Exa refused three of six. A provider then counted as used up, though a second later it answered | Two requests at a time for each provider, and a refusal of up to eight seconds is waited out, four tries (`plugin/websearch/mcp.ts` `paced`) |
| D205 | Medium | A web search the person had connected as an MCP server was not used when the built-in ones were out of quota or none was chosen | It stands by for `websearch` and `research` (`plugin/websearch/connected.ts`). It is asked only after a refusal, never listed or picked at random |
| D206 | Medium | Two laptop actions at the same moment linked to the same entry of the step log, so its check called the log changed. Nobody saw it, because nothing called the check: the owner's log had 18 such places in 719 entries | Entries are written one after the other, also across processes, and older ones side by side are told from a changed log (`laptop/audit.ts`) |
| D207 | High | Text written to the clipboard of a virtual desktop went to the person's own clipboard: the writer was started without the desktop's environment | Reader and writer use the desktop they belong to (`laptop/system.ts`) |
| D208 | High | A call that had just failed was refused once more although a shell command or a desktop action had changed things since, so a repaired test was not run again at once | The guard counts those as a change too; the step ceiling still counts file changes only (`session/runner/step.ts`) |
| D209 | High | Desktop calls sent together ran at the same moment, so a clipboard was read before it was written and a click could overtake a key | They run in the order they were asked for |
| D210 | Medium | `"50"` where a number belongs was refused, and Haiku sent it again and gave up | A refused value that is plainly a number, `true` or `false` is read as one (`tool/runtime.ts`) |
| D211 | Medium | After a task that ended by stopping its virtual desktop, the verifier looked for the window on the person's screen, failed the work and had it done again | It is told that the desktop was stopped and judges by the tool results |
| D212 | Medium | Since version 254 `systemd-run` rewrites `$` in a command, so a limited command with a variable did something else | `--expand-environment=no` where it is known (`laptop/sandbox.ts`) |
| D213 | Medium | The text of a handoff task was run by the server's shell when it held `$(...)` | It is quoted (`laptop/handoff.ts`) |
| D214 | Low | A word in small letters was not found on the screen ("Fil" for "File") | The picture is read once more, three times larger, before the answer is no |
| D215 | Medium | A macro saved after another call of the macro, plan or verify tool held that call as a step and could not be replayed | Looking and bookkeeping are left out (`laptop/macro.ts`) |

Built: workflow templates (`/recipe`), a test for D202, and 15 laptop functions that had no caller: `laptop_doctor about: history`, `laptop_system` with `desktops`, `move_to_desktop`,
`tidy_folder` and `find_duplicates`, notes on one app in `laptop_memory`, and macros that keep their record and retire after three failures in a row. Tidying and setting duplicates aside
replaced a file of the same name; they no longer do.

**D216 to D222, 2026-12-25 night: two weeks of OpenCode merged (branch `upstream-sync`), and what the joint of both sides broke.**

| ID | Severity | Defect | Fix |
|---|---|---|---|
| D216 | Low | One warning for each skill defined twice, on every scan: 24,150 lines and 7 MB of a 35 MB log, so real errors were hard to find | One line for each scan names them all (`config/plugin/skill.ts`) |
| D217 | High | The text a person typed after a slash command could form a shell block of its own in the command's template and run | From upstream, with this fork's sandbox around it: shell blocks come only from the template as written (`config/plugin/command.ts`) |
| D218 | High | A permission rule for an absolute path did not match the same file named by a relative one | From upstream; this fork's reasons for a decision and its approval of several files at once use the same aliases (`permission.ts`, `file-write.ts`) |
| D219 | High | After the merge, `/goal` and the automatic check would have ended in silence: upstream looks for the goal's own start message, which an automatic check and a goal that moved to the next part of a session do not have | Both are recognised (`plugin/goal.ts` `round`) |
| D220 | Medium | Upstream holds a helper's report until the work it started is done. The harness record, the "waiting" state and the answer to a teammate were made only for reports sent at once | Both ways go through one function (`session/execution/subagent-report.ts` `recorded`) |
| D221 | High | Upstream builds the program with a Rust web app and fails without it, so `setup.sh` and `/evolve` would have stopped | This fork builds and serves its own web app, which has the harness pages (`cli/script/app-assets.ts`, `cli/src/app-assets.ts`) |
| D222 | Medium | Upstream's new Code Mode catalog names only the namespaces, not the tools in them | Every tool stays named (`codemode/catalog.ts` `names`) |

Taken from upstream as it is: opt-in environment secrets, `idle_compaction` and `wait` are gone; the list of helpers and background work is in every compaction, no longer behind `compaction_jobs`.
Kept although upstream removed it: the `webfetch` tool, the SolidJS web app and its plugins. That web app signs in with the password; upstream's pairing links no longer set a cookie for it.

## Checked and not a defect


- `/packs` and `/highlights` were flagged by the page walk: a word containing "nan", and a page shown only when there are
  release notes.
- A malformed provider reply ends in an error and no fallback. The error is shown and names the cause.
- The verifier's start and end are not in the stored event log. They are live events by design; the evidence row is kept.
- A first round of live failures came from the audit's own setup: the test projects were inside the binary's folder, which is protected.
