# OmniRoute in OpenCode

OmniRoute is a local gateway: it signs in to AI accounts and serves their models at one address. `/omniroute` sets it up and manages it.

## Use

1. `/omniroute`, then Enter on **Set it up for me**. OpenCode installs it if needed, starts it on this computer only, makes itself a key and saves it.
2. Pick an account under **Add an account**. A sign-in opens the browser; an API key is pasted once.
3. The account's models are in `/models`. The list is read again after every change and every two minutes.

It needs Node.js 22.22.2 or later (or 24 to 26) and about 2.5 GB of disk. An OmniRoute you installed yourself is used as it is. **Use one on another computer** takes an https address and a key; its accounts are managed there.

## Accounts

Every AI provider that OmniRoute knows is offered, read from its own catalogue: browser sign-ins (Codex, Claude Code, Antigravity, Copilot, Kiro, Cursor and more), API keys, web sessions, and servers of your own. `/` searches them. Several accounts of one provider work side by side.

You decide which accounts to connect, and you answer for that choice. Some providers limit where a plan may be used: Anthropic and Google, for example, do not allow Claude and Antigravity plan sign-ins in other tools ([Anthropic](https://code.claude.com/docs/en/legal-and-compliance), [Google](https://www.infoworld.com/article/4255695)). OpenCode does not stop you.

OmniRoute's free providers without an account are not listed: they need a browser runtime and answered with an error when tried (2026-12-24). A model named in your config is always listed.

## Background service

After the first set-up, OpenCode starts OmniRoute with itself and looks every 20 seconds whether it still runs. A stopped one is started again; after three failed starts in a row the reason stays on the page and in `/doctor`. **Stop** on the page turns this off until you start it again. While it starts, the last model list stands in, so a session keeps its model. Its state is on the Home footer, in `/system` → Background jobs, and in `/doctor`.

## How it is built

| Part | Where |
| --- | --- |
| Install, start, stop, accounts, sign-in, usage | `packages/core/src/gateway/omniroute.ts` |
| Providers on offer | `packages/core/src/gateway/providers.ts` |
| Background service | `tend` in `omniroute.ts`, started in `packages/server/src/process.ts` |
| Its source | `vendor/omniroute`; the public copy of this project leaves it out, since the published build is what runs |
| Which models are listed | `packages/core/src/gateway/catalog.ts` |
| Live models as a provider | `packages/core/src/plugin/provider/omniroute.ts` |
| API | `packages/protocol/src/groups/gateway.ts`, `packages/server/src/handlers/gateway.ts` |
| Page | `packages/tui/src/feature-plugins/system/gateway-rows.ts`, `gateway-actions.tsx` |

- **Upstream:** [cheaper-inference/OmniRoute](https://github.com/cheaper-inference/OmniRoute) 3.8.55, commit `07315b10`, MIT. Its source is in `vendor/omniroute`, unchanged, without its tests and translated documents.
- **What runs:** the published build of that same version, because building it takes long and much memory (it did not finish within ten minutes on a busy laptop with 24 GB, so this way is not proven yet). `bun run omniroute:build` builds the copy in the project, and OpenCode then runs that one.
- **Why not upstream's OpenCode plugin:** it lists models but does not install, start or sign in, and would be a second provider beside this one.
- **One place for accounts:** OmniRoute stores accounts, their secrets and their usage. OpenCode reads them and keeps no copy, so the two cannot disagree. OpenCode stores its own key (credential store), whether to keep the service running and the last model list (`omniroute/` in its data folder), and an audit line for each change.
- **Model choice stays with OpenCode.** The models are ordinary models: agents, tiers, fallbacks and profiles use them like any other. `OmniRoute Auto` leaves the choice to the gateway for whoever picks it.
- **Authority:** changes need the person's own interface; agents and scripts are refused. Management uses OmniRoute's documented local token, which works only from this computer.
- **Numbers:** plan limits come from the providers. Requests, tokens and cost are counted by the gateway; cost is an estimate at API prices, not what a plan bills.

## Move to a newer OmniRoute

1. Clone the new tag elsewhere and replace `vendor/omniroute` with its files, leaving out `docs/i18n`, `tests` and `.i18n-state.json`. Update `VENDORED.md`. Its own `.gitignore` hides some of its files, so add them with `git add -f`.
2. Compare what `omniroute.ts` calls: `src/app/api/{oauth,providers,keys,usage}`, `bin/cli/utils/cliToken.mjs`, `bin/cli/commands/serve.mjs`.
3. Change `TESTED`, run `bun run test test/gateway test/plugin/provider-omniroute.test.ts` in `packages/core`, then try it with a separate `DATA_DIR` and port.

People whose OmniRoute was installed by OpenCode are then offered the update: it backs up first, and puts the old version back if the new one does not start.
