# Harness inventory (generated)

Written by `bun scripts/harness-inventory.ts`. Do not edit by hand. A zero means nothing was found by name, which needs a look; it is not proof of dead code.

## Packages

| Package | Modules | Reached from the `opencode` binary |
| --- | --- | --- |
| schema | 130 | 129 |
| protocol | 72 | 69 |
| core | 963 | 930 |
| server | 95 | 91 |
| cli | 134 | 127 |
| tui | 430 | 424 |
| app | 841 | 0 |
| client | 28 | 23 |
| plugin | 91 | 13 |
| ai | 298 | 284 |
| codemode | 15 | 13 |
| sdk | 27 | 0 |
| util | 50 | 42 |
| session-ui | 211 | 0 |
| ui | 289 | 0 |
| desktop | 162 | 0 |
| plugin-browser | 19 | 17 |
| gui-plugins | 1071 | 0 |

## Core, server, CLI and terminal modules the binary does not import

| Module | Reached another way | Imported by |
| --- | --- | --- |
| `cli/src/claude-folder-worker.ts` | no | nothing |
| `cli/src/node/index.ts` | no | nothing |
| `cli/src/node/plugin-runtime.effect.ts` | no | `cli/src/node/index.ts` |
| `cli/src/node/plugin-runtime.promise.ts` | no | `cli/src/node/index.ts` |
| `cli/src/node/target.ts` | no | nothing |
| `cli/src/photon-worker.ts` | no | nothing |
| `cli/src/ui/timeline.tsx` | no | nothing |
| `core/src/account/sql.ts` | no | nothing |
| `core/src/cache-report.ts` | script, app, desktop or SDK | `scripts/cache-report.ts` |
| `core/src/config/host.ts` | no | nothing |
| `core/src/database/sqlite.node.ts` | no | nothing |
| `core/src/database/sqlite.workerd.ts` | script, app, desktop or SDK | `server/src/workerd.ts` |
| `core/src/database/v1-migration.noop.ts` | no | nothing |
| `core/src/dev-mcp.ts` | script, app, desktop or SDK | `scripts/dev-mcp.ts` |
| `core/src/effect/client-tls/client-tls.node.ts` | no | nothing |
| `core/src/effect/client-tls/client-tls.ts` | no | nothing |
| `core/src/effect/client-tls/client-tls.workerd.ts` | no | nothing |
| `core/src/effect/websocket-constructor/websocket-constructor.node.ts` | no | nothing |
| `core/src/effect/websocket-constructor/websocket-constructor.workerd.ts` | no | nothing |
| `core/src/filesystem/fff.node.ts` | no | nothing |
| `core/src/filesystem/fff.workerd.ts` | no | nothing |
| `core/src/image/photon-wasm.node.ts` | no | nothing |
| `core/src/image/photon-wasm.workerd.ts` | no | nothing |
| `core/src/learn.ts` | script, app, desktop or SDK | `scripts/learn.ts` |
| `core/src/machine/worker-client.ts` | script, app, desktop or SDK | `server/src/workerd-machine-link.ts`, `sdk/src/internal/environment/effect-worker-transport.ts`, `sdk/src/internal/environment/promise.ts` +1 |
| `core/src/machine/x25519.workerd.ts` | no | nothing |
| `core/src/orchestration/evolution/laptop-runner.ts` | script, app, desktop or SDK | `scripts/evolution-laptop-runner.ts` |
| `core/src/orchestration/evolution/scout-tick.ts` | script, app, desktop or SDK | `scripts/scout-tick.ts` |
| `core/src/orchestration/laptop/mcp.ts` | no | nothing |
| `core/src/orchestration/supervisor/revive.ts` | no | nothing |
| `core/src/orchestration/vault-seed.ts` | script, app, desktop or SDK | `scripts/vault-seed-build.ts` |
| `core/src/persistent-pty/binary.node.ts` | no | nothing |
| `core/src/persistent-pty/binary.workerd.ts` | no | nothing |
| `core/src/plugin/provider/claude-agent/claude/agent-sdk.workerd.ts` | no | nothing |
| `core/src/pty/pty.node.ts` | no | nothing |
| `core/src/pty/pty.ts` | no | nothing |
| `core/src/pty/pty.workerd.ts` | no | nothing |
| `core/src/skill-hub.ts` | script, app, desktop or SDK | `scripts/skill-hub.ts` |
| `core/src/steward-budget.ts` | script, app, desktop or SDK | `scripts/steward-tick.ts` |
| `core/src/trajectory.ts` | script, app, desktop or SDK | `scripts/export-trajectories.ts` |
| `server/src/fetch.ts` | script, app, desktop or SDK | `server/src/workerd.ts`, `sdk/src/internal/host.ts` |
| `server/src/options.ts` | no | nothing |
| `server/src/workerd-machine-link.ts` | script, app, desktop or SDK | `server/src/workerd.ts` |
| `server/src/workerd.ts` | script, app, desktop or SDK | `sdk/src/internal/workerd.ts` |
| `tui/src/attention-sounds.node.ts` | no | nothing |
| `tui/src/editor-zed-sqlite.node.ts` | no | nothing |
| `tui/src/mini/tool.public.ts` | no | nothing |
| `tui/src/mini/types.ts` | no | nothing |
| `tui/src/plugin/runtime-plugin-support.node.ts` | no | nothing |
| `tui/src/util/string-width.node.ts` | no | nothing |

## HTTP endpoints (392)

| Endpoint | Route | Terminal callers | CLI callers | Other clients |
| --- | --- | --- | --- | --- |
| `server.info` | GET /api/info | 3 | 3 | 24 |
| `server.pair` | POST /api/pair | 1 | 1 | 1 |
| `server.connect` | GET /auth/connect/{code} | 3 | 1 | 74 |
| `location.get` | GET /api/location | 51 | 9 | 84 |
| `location.reload` | POST /api/location/reload | 1 | 2 | 3 |
| `agent.list` | GET /api/agent | 10 | 4 | 17 |
| `agent.get` | GET /api/agent/{agentID} | 9 | 4 | 29 |
| `plugin.list` | GET /api/plugin | 6 | 4 | 9 |
| `plugin.gui` | GET /api/plugin/gui | 0 | 0 | 1 |
| `plugin.check` | POST /api/plugin/check | 2 | 1 | 2 |
| `plugin.update` | POST /api/plugin/update | 3 | 1 | 4 |
| `session.list` | GET /api/session | 37 | 6 | 87 |
| `session.create` | POST /api/session | 9 | 5 | 21 |
| `experimental.session.stats` | GET /api/experimental/session/stats | 3 | 1 | 0 |
| `experimental.session.import` | POST /api/experimental/session/import | 1 | 1 | 1 |
| `experimental.session.export` | GET /api/experimental/session/{sessionID}/export | 2 | 1 | 11 |
| `session.active` | GET /api/session/active | 10 | 2 | 35 |
| `session.get` | GET /api/session/{sessionID} | 53 | 11 | 113 |
| `session.remove` | DELETE /api/session/{sessionID} | 5 | 4 | 42 |
| `session.update` | PATCH /api/session/{sessionID} | 11 | 6 | 34 |
| `session.fork` | POST /api/session/{sessionID}/fork | 2 | 5 | 2 |
| `session.switchAgent` | POST /api/session/{sessionID}/agent | 3 | 2 | 1 |
| `session.switchModel` | POST /api/session/{sessionID}/model | 2 | 2 | 5 |
| `session.move` | POST /api/session/{sessionID}/move | 5 | 0 | 16 |
| `session.prompt` | POST /api/session/{sessionID}/prompt | 18 | 6 | 16 |
| `session.command` | POST /api/session/{sessionID}/command | 6 | 2 | 14 |
| `experimental.session.skill` | POST /api/experimental/session/{sessionID}/skill | 6 | 0 | 1 |
| `session.synthetic` | POST /api/session/{sessionID}/synthetic | 1 | 1 | 0 |
| `session.shell` | POST /api/session/{sessionID}/shell | 3 | 0 | 3 |
| `session.compact` | POST /api/session/{sessionID}/compact | 4 | 1 | 7 |
| `experimental.session.wait` | POST /api/experimental/session/{sessionID}/wait | 3 | 1 | 9 |
| `session.revert.stage` | POST /api/session/{sessionID}/revert/stage | 3 | 0 | 1 |
| `session.revert.clear` | DELETE /api/session/{sessionID}/revert | 3 | 0 | 5 |
| `session.revert.commit` | POST /api/session/{sessionID}/revert/commit | 1 | 0 | 2 |
| `experimental.session.contextUsage` | GET /api/experimental/session/{sessionID}/context/usage | 0 | 0 | 0 |
| `experimental.session.contextRaw` | GET /api/experimental/session/{sessionID}/context/raw | 0 | 0 | 0 |
| `session.context` | GET /api/session/{sessionID}/context | 28 | 1 | 9 |
| `experimental.session.report` | GET /api/experimental/session/{sessionID}/report | 1 | 0 | 0 |
| `session.diff` | GET /api/session/{sessionID}/diff | 2 | 1 | 5 |
| `session.inbox.list` | GET /api/session/{sessionID}/inbox | 6 | 1 | 9 |
| `session.inbox.cancel` | DELETE /api/session/{sessionID}/inbox/{inboxID} | 2 | 1 | 4 |
| `session.inbox.update` | PATCH /api/session/{sessionID}/inbox/{inboxID} | 2 | 0 | 6 |
| `experimental.session.instructions.entry.list` | GET /api/experimental/session/{sessionID}/instructions/entries | 1 | 0 | 0 |
| `experimental.session.instructions.entry.put` | PUT /api/experimental/session/{sessionID}/instructions/entries/{key} | 1 | 0 | 0 |
| `experimental.session.instructions.entry.remove` | DELETE /api/experimental/session/{sessionID}/instructions/entries/{key} | 1 | 0 | 0 |
| `session.generate` | POST /api/session/{sessionID}/generate | 2 | 0 | 1 |
| `experimental.session.log` | GET /api/experimental/session/{sessionID}/log | 2 | 0 | 6 |
| `session.interrupt` | POST /api/session/{sessionID}/interrupt | 9 | 4 | 9 |
| `session.background` | POST /api/session/{sessionID}/background | 4 | 0 | 13 |
| `session.message.get` | GET /api/session/{sessionID}/message/{messageID} | 27 | 3 | 54 |
| `session.form.list` | GET /api/session/{sessionID}/form | 9 | 2 | 12 |
| `session.form.create` | POST /api/session/{sessionID}/form | 4 | 1 | 2 |
| `session.form.get` | GET /api/session/{sessionID}/form/{formID} | 8 | 2 | 14 |
| `session.form.cancel` | DELETE /api/session/{sessionID}/form/{formID} | 3 | 2 | 8 |
| `session.form.reply` | POST /api/session/{sessionID}/form/{formID}/reply | 3 | 2 | 7 |
| `session.environment` | PUT /api/session/{sessionID}/environment | 2 | 1 | 0 |
| `session.view` | POST /api/session/{sessionID}/view | 7 | 0 | 21 |
| `session.message.list` | GET /api/session/{sessionID}/message | 23 | 2 | 43 |
| `model.list` | GET /api/model | 20 | 4 | 30 |
| `model.default` | GET /api/model/default | 8 | 1 | 6 |
| `experimental.generate.text` | POST /api/experimental/generate/text | 2 | 0 | 2 |
| `experimental.generate.textLegacy` | POST /api/experimental/generate | 0 | 0 | 0 |
| `experimental.generate.image` | POST /api/experimental/generate/image | 0 | 0 | 0 |
| `experimental.generate.video.create` | POST /api/experimental/generate/video | 0 | 0 | 0 |
| `experimental.generate.video.get` | GET /api/experimental/generate/video/{id} | 0 | 0 | 0 |
| `experimental.generate.decisions` | POST /api/experimental/generate/decisions | 0 | 0 | 0 |
| `experimental.voice.models` | GET /api/experimental/voice/models | 1 | 0 | 1 |
| `experimental.voice.session` | POST /api/experimental/voice/session | 1 | 0 | 2 |
| `experimental.voice.transcribe` | POST /api/experimental/voice/transcribe | 1 | 0 | 0 |
| `provider.list` | GET /api/provider | 11 | 1 | 28 |
| `provider.get` | GET /api/provider/{providerID} | 10 | 1 | 29 |
| `integration.list` | GET /api/integration | 3 | 3 | 9 |
| `integration.get` | GET /api/integration/{integrationID} | 4 | 2 | 7 |
| `experimental.integration.wellknown.add` | POST /api/experimental/integration/wellknown | 0 | 1 | 0 |
| `integration.connect.key` | POST /api/integration/{integrationID}/connect/key | 2 | 1 | 3 |
| `integration.connect.external` | POST /api/integration/{integrationID}/connect/external | 1 | 1 | 1 |
| `integration.oauth.connect` | POST /api/integration/{integrationID}/connect/oauth | 2 | 1 | 3 |
| `integration.oauth.status` | GET /api/integration/{integrationID}/connect/oauth/{attemptID} | 2 | 1 | 4 |
| `integration.oauth.cancel` | DELETE /api/integration/{integrationID}/connect/oauth/{attemptID} | 2 | 1 | 3 |
| `integration.oauth.complete` | POST /api/integration/{integrationID}/connect/oauth/{attemptID}/complete | 1 | 1 | 3 |
| `integration.command.connect` | POST /api/integration/{integrationID}/connect/command | 1 | 1 | 2 |
| `integration.command.status` | GET /api/integration/{integrationID}/connect/command/{attemptID} | 1 | 1 | 4 |
| `integration.command.cancel` | DELETE /api/integration/{integrationID}/connect/command/{attemptID} | 1 | 1 | 3 |
| `mcp.list` | GET /api/mcp | 11 | 3 | 11 |
| `experimental.mcp.add` | PUT /api/experimental/mcp/{server} | 4 | 1 | 4 |
| `experimental.mcp.remove` | DELETE /api/experimental/mcp/{server} | 0 | 2 | 1 |
| `experimental.mcp.connect` | POST /api/experimental/mcp/{server}/connect | 2 | 0 | 4 |
| `experimental.mcp.disconnect` | POST /api/experimental/mcp/{server}/disconnect | 2 | 0 | 2 |
| `mcp.resource.catalog` | GET /api/mcp/resource | 0 | 0 | 2 |
| `experimental.mcp.app.resource` | POST /api/experimental/mcp/{server}/app/resource | 0 | 0 | 1 |
| `experimental.mcp.app.call` | POST /api/experimental/mcp/{server}/app/call | 0 | 0 | 1 |
| `experimental.mcp.client.token` | POST /api/experimental/client-mcp/token | 0 | 0 | 0 |
| `experimental.mcp.client` | GET /api/experimental/client-mcp | 1 | 1 | 1 |
| `credential.list` | GET /api/credential | 1 | 3 | 3 |
| `credential.create` | POST /api/credential | 0 | 1 | 1 |
| `credential.update` | PATCH /api/credential/{credentialID} | 1 | 0 | 1 |
| `credential.remove` | DELETE /api/credential/{credentialID} | 1 | 3 | 3 |
| `credential.activate` | POST /api/credential/{credentialID}/activate | 1 | 1 | 3 |
| `project.list` | GET /api/project | 11 | 3 | 42 |
| `project.update` | PATCH /api/project/{projectID} | 3 | 1 | 11 |
| `form.list` | GET /api/form | 11 | 4 | 13 |
| `permission.request.list` | GET /api/permission/request | 3 | 0 | 3 |
| `permission.saved.list` | GET /api/permission/saved | 1 | 0 | 1 |
| `permission.saved.update` | PATCH /api/permission/saved/{id} | 0 | 0 | 1 |
| `permission.saved.remove` | DELETE /api/permission/saved/{id} | 0 | 0 | 0 |
| `session.permission.create` | POST /api/session/{sessionID}/permission | 5 | 1 | 1 |
| `session.permission.list` | GET /api/session/{sessionID}/permission | 11 | 1 | 10 |
| `session.permission.get` | GET /api/session/{sessionID}/permission/{requestID} | 12 | 1 | 10 |
| `session.permission.reply` | POST /api/session/{sessionID}/permission/{requestID}/reply | 4 | 1 | 4 |
| `fs.read` | GET /api/fs/read/* | 0 | 0 | 0 |
| `fs.list` | GET /api/fs/list | 0 | 0 | 1 |
| `fs.find` | GET /api/fs/find | 0 | 0 | 1 |
| `experimental.fs.write` | POST /api/experimental/fs/write | 0 | 0 | 0 |
| `experimental.fs.watch` | POST /api/experimental/fs/watch | 0 | 0 | 0 |
| `experimental.fs.unwatch` | DELETE /api/experimental/fs/watch | 0 | 0 | 0 |
| `command.list` | GET /api/command | 9 | 2 | 15 |
| `skill.list` | GET /api/skill | 11 | 1 | 8 |
| `experimental.skill.file` | GET /api/experimental/skill/{skillID}/file/* | 3 | 0 | 5 |
| `rpc.call` | POST /api/rpc/{rpcID}/{method} | 0 | 0 | 2 |
| `event.subscribe` | GET /api/event | 1 | 4 | 12 |
| `pty.list` | GET /api/pty | 0 | 0 | 0 |
| `pty.create` | POST /api/pty | 0 | 0 | 0 |
| `pty.get` | GET /api/pty/{ptyID} | 0 | 0 | 0 |
| `pty.update` | PUT /api/pty/{ptyID} | 0 | 0 | 0 |
| `pty.remove` | DELETE /api/pty/{ptyID} | 0 | 0 | 0 |
| `pty.connect.token` | POST /api/pty/{ptyID}/connect-token | 0 | 0 | 0 |
| `pty.connect` | GET /api/pty/{ptyID}/connect | 0 | 0 | 0 |
| `experimental.persistentPty.read` | GET /api/experimental/session/{sessionID}/terminal/read | 0 | 1 | 0 |
| `experimental.persistentPty.list` | GET /api/experimental/session/{sessionID}/terminal | 1 | 0 | 1 |
| `experimental.persistentPty.create` | POST /api/experimental/session/{sessionID}/terminal | 1 | 0 | 1 |
| `experimental.persistentPty.shutdown` | POST /api/experimental/persistent-pty/shutdown | 0 | 1 | 1 |
| `experimental.persistentPty.handoff` | POST /api/experimental/persistent-pty/handoff | 0 | 0 | 1 |
| `experimental.persistentPty.get` | GET /api/experimental/persistent-pty/{ptyID} | 1 | 0 | 1 |
| `experimental.persistentPty.update` | PUT /api/experimental/persistent-pty/{ptyID} | 0 | 0 | 1 |
| `experimental.persistentPty.remove` | DELETE /api/experimental/persistent-pty/{ptyID} | 0 | 0 | 1 |
| `experimental.persistentPty.snapshot` | GET /api/experimental/persistent-pty/{ptyID}/snapshot | 1 | 0 | 1 |
| `experimental.persistentPty.connectToken` | POST /api/experimental/persistent-pty/{ptyID}/connect-token | 0 | 0 | 1 |
| `experimental.persistentPty.connect` | GET /api/experimental/persistent-pty/{ptyID}/connect | 1 | 0 | 1 |
| `experimental.media.get` | GET /api/experimental/media/{hash} | 4 | 0 | 10 |
| `experimental.blob.list` | GET /api/experimental/blob | 0 | 0 | 2 |
| `experimental.blob.create` | POST /api/experimental/blob | 0 | 0 | 2 |
| `experimental.blob.get` | GET /api/experimental/blob/{blobID} | 0 | 1 | 5 |
| `experimental.blob.update` | PATCH /api/experimental/blob/{blobID} | 0 | 0 | 1 |
| `experimental.blob.remove` | DELETE /api/experimental/blob/{blobID} | 0 | 0 | 2 |
| `experimental.blob.content` | GET /api/experimental/blob/{blobID}/content | 0 | 0 | 1 |
| `experimental.browser.tunnel` | GET /api/experimental/browser/tunnel | 0 | 0 | 2 |
| `experimental.automation.create` | POST /api/experimental/automation | 0 | 0 | 0 |
| `experimental.automation.list` | GET /api/experimental/automation | 0 | 0 | 2 |
| `experimental.automation.get` | GET /api/experimental/automation/{automationID} | 0 | 0 | 2 |
| `experimental.automation.update` | PATCH /api/experimental/automation/{automationID} | 0 | 0 | 0 |
| `experimental.automation.delete` | DELETE /api/experimental/automation/{automationID} | 0 | 0 | 0 |
| `experimental.automation.pause` | POST /api/experimental/automation/{automationID}/pause | 0 | 0 | 0 |
| `experimental.automation.resume` | POST /api/experimental/automation/{automationID}/resume | 0 | 0 | 0 |
| `experimental.automation.run` | POST /api/experimental/automation/{automationID}/run | 0 | 0 | 0 |
| `experimental.automation.trigger` | POST /api/experimental/automation/{automationID}/trigger | 0 | 0 | 0 |
| `experimental.artifacts.providers` | GET /api/experimental/artifacts/providers | 0 | 0 | 0 |
| `experimental.artifacts.list` | GET /api/experimental/artifacts | 2 | 0 | 3 |
| `experimental.artifacts.create` | POST /api/experimental/artifacts | 0 | 0 | 2 |
| `experimental.artifacts.get` | GET /api/experimental/artifacts/{artifactID} | 7 | 0 | 3 |
| `experimental.artifacts.update` | PATCH /api/experimental/artifacts/{artifactID} | 0 | 0 | 1 |
| `experimental.artifacts.delete` | DELETE /api/experimental/artifacts/{artifactID} | 2 | 0 | 3 |
| `experimental.artifacts.view` | GET /api/experimental/artifacts/{artifactID}/view/* | 0 | 0 | 0 |
| `experimental.secret.list` | GET /api/experimental/secret | 0 | 0 | 3 |
| `experimental.secret.set` | PUT /api/experimental/secret | 0 | 1 | 5 |
| `experimental.secret.remove` | DELETE /api/experimental/secret | 0 | 0 | 2 |
| `experimental.job.list` | GET /api/experimental/job | 3 | 1 | 2 |
| `experimental.job.cancel` | POST /api/experimental/job/{id}/cancel | 3 | 1 | 2 |
| `experimental.machine.link` | GET /api/experimental/machine/link | 0 | 0 | 0 |
| `experimental.machine.list` | GET /api/experimental/machine | 0 | 2 | 2 |
| `experimental.machine.add` | POST /api/experimental/machine | 0 | 2 | 1 |
| `experimental.machine.remove` | DELETE /api/experimental/machine/{name} | 0 | 1 | 2 |
| `experimental.machine.update` | POST /api/experimental/machine/{name}/update | 0 | 1 | 1 |
| `experimental.machine.file.ticket` | POST /api/experimental/machine/file/ticket | 0 | 0 | 1 |
| `experimental.machine.file.read` | GET /api/experimental/machine/file/read | 0 | 0 | 3 |
| `experimental.machine.file.list` | GET /api/experimental/machine/file/list | 0 | 0 | 2 |
| `experimental.push.get` | GET /api/experimental/push | 18 | 4 | 72 |
| `experimental.push.device.register` | PUT /api/experimental/push/device/{deviceID} | 0 | 0 | 0 |
| `experimental.push.device.remove` | DELETE /api/experimental/push/device/{deviceID} | 0 | 0 | 0 |
| `experimental.push.device.update` | PATCH /api/experimental/push/device/{deviceID} | 0 | 0 | 0 |
| `experimental.push.device.session.set` | PUT /api/experimental/push/device/{deviceID}/session/{sessionID} | 0 | 0 | 0 |
| `experimental.push.device.session.remove` | DELETE /api/experimental/push/device/{deviceID}/session/{sessionID} | 0 | 0 | 0 |
| `experimental.push.session.set` | PUT /api/experimental/push/session/{sessionID} | 6 | 2 | 26 |
| `experimental.push.session.remove` | DELETE /api/experimental/push/session/{sessionID} | 2 | 1 | 10 |
| `experimental.push.settings.set` | PUT /api/experimental/push/settings | 0 | 0 | 1 |
| `experimental.space.write` | POST /api/experimental/space/write | 0 | 0 | 0 |
| `experimental.space.sync` | POST /api/experimental/space/sync | 0 | 0 | 0 |
| `experimental.space.subscribe` | POST /api/experimental/space/subscribe | 0 | 0 | 0 |
| `experimental.space.unsubscribe` | POST /api/experimental/space/unsubscribe | 0 | 0 | 0 |
| `experimental.space.reset` | POST /api/experimental/space/reset | 0 | 0 | 0 |
| `shell.list` | GET /api/shell | 4 | 1 | 11 |
| `shell.create` | POST /api/shell | 2 | 1 | 4 |
| `shell.get` | GET /api/shell/{id} | 8 | 1 | 23 |
| `shell.remove` | DELETE /api/shell/{id} | 2 | 1 | 7 |
| `shell.output` | GET /api/shell/{id}/output | 4 | 0 | 7 |
| `reference.list` | GET /api/reference | 2 | 0 | 4 |
| `worktree.list` | GET /api/worktree | 2 | 1 | 31 |
| `worktree.create` | POST /api/worktree | 3 | 1 | 6 |
| `worktree.remove` | DELETE /api/worktree | 1 | 0 | 16 |
| `worktree.refresh` | POST /api/worktree/refresh | 2 | 0 | 7 |
| `vcs.init` | POST /api/vcs/init | 0 | 0 | 1 |
| `vcs.get` | GET /api/vcs | 5 | 0 | 16 |
| `vcs.base` | GET /api/vcs/base | 4 | 0 | 0 |
| `vcs.status` | GET /api/vcs/status | 5 | 0 | 6 |
| `vcs.branch.list` | GET /api/vcs/branch | 2 | 0 | 10 |
| `vcs.diff` | GET /api/vcs/diff | 1 | 0 | 2 |
| `debug.heapDump` | POST /api/debug/heap-dump | 0 | 1 | 2 |
| `debug.location.list` | GET /api/debug/location | 4 | 0 | 2 |
| `debug.location.evict` | DELETE /api/debug/location | 1 | 0 | 1 |
| `experimental.migration.v1.status` | GET /api/experimental/migration/v1 | 1 | 0 | 1 |
| `experimental.admission.get` | GET /api/experimental/admission | 3 | 1 | 1 |
| `experimental.admission.admit` | POST /api/experimental/admission | 2 | 0 | 0 |
| `experimental.admission.project.get` | GET /api/experimental/admission/project | 1 | 0 | 0 |
| `experimental.admission.project.update` | POST /api/experimental/admission/project | 1 | 0 | 0 |
| `experimental.block.list` | GET /api/experimental/block | 5 | 0 | 0 |
| `experimental.block.answer` | POST /api/experimental/block/{blockID}/answer | 3 | 0 | 1 |
| `experimental.auth.token` | POST /api/experimental/auth/token | 0 | 1 | 0 |
| `experimental.chain.members` | GET /api/experimental/chain/{sessionID} | 2 | 0 | 0 |
| `experimental.chain.interrupt` | POST /api/experimental/chain/{sessionID}/interrupt | 1 | 0 | 0 |
| `experimental.chain.export` | GET /api/experimental/chain/{sessionID}/export | 0 | 0 | 0 |
| `experimental.change.list` | GET /api/experimental/change/{sessionID} | 2 | 0 | 1 |
| `experimental.change.undo` | POST /api/experimental/change/{sessionID}/{changeID}/undo | 1 | 0 | 0 |
| `experimental.versions.list` | GET /api/experimental/versions | 3 | 0 | 0 |
| `experimental.versions.status` | GET /api/experimental/versions-status | 5 | 1 | 0 |
| `experimental.versions.preview` | GET /api/experimental/versions/{versionID}/rollback | 2 | 0 | 0 |
| `experimental.versions.rollback` | POST /api/experimental/versions/{versionID}/rollback | 2 | 0 | 0 |
| `experimental.packs.list` | GET /api/experimental/packs | 2 | 0 | 1 |
| `experimental.packs.apply` | POST /api/experimental/packs/{packName}/apply | 2 | 0 | 0 |
| `experimental.skillpool.list` | GET /api/experimental/skillpool | 1 | 0 | 1 |
| `experimental.skillpool.state` | POST /api/experimental/skillpool/{name}/{hash}/state | 1 | 0 | 1 |
| `experimental.skillpool.pin` | POST /api/experimental/skillpool/{name}/{hash}/pin | 1 | 0 | 0 |
| `experimental.memory.list` | GET /api/experimental/memory | 7 | 0 | 2 |
| `experimental.memory.import` | POST /api/experimental/memory/import | 0 | 0 | 0 |
| `experimental.runtime.status` | GET /api/experimental/runtime/status | 6 | 0 | 0 |
| `experimental.runtime.operations` | GET /api/experimental/runtime/operations | 2 | 0 | 0 |
| `experimental.runtime.cancel` | POST /api/experimental/runtime/operation/{operationID}/cancel | 3 | 0 | 1 |
| `experimental.runtime.prioritize` | POST /api/experimental/runtime/prioritize | 1 | 0 | 0 |
| `experimental.runtime.viewState` | GET /api/experimental/session/{sessionID}/view | 0 | 0 | 0 |
| `experimental.runtime.saveViewState` | PUT /api/experimental/session/{sessionID}/view | 0 | 0 | 0 |
| `experimental.setup.export` | GET /api/experimental/setup/export | 0 | 1 | 0 |
| `experimental.setup.import` | POST /api/experimental/setup/import | 1 | 1 | 0 |
| `experimental.find.search` | GET /api/experimental/find | 3 | 1 | 22 |
| `experimental.find.prepare` | POST /api/experimental/find/prepare | 2 | 2 | 2 |
| `experimental.find.ask` | POST /api/experimental/find/ask | 1 | 0 | 1 |
| `experimental.find.install` | POST /api/experimental/find/install | 2 | 1 | 1 |
| `experimental.find.try` | POST /api/experimental/find/try | 0 | 3 | 24 |
| `experimental.find.installed` | GET /api/experimental/find/installed | 0 | 2 | 4 |
| `experimental.find.uninstall` | POST /api/experimental/find/uninstall | 0 | 1 | 1 |
| `experimental.find.rollback` | POST /api/experimental/find/rollback | 2 | 0 | 0 |
| `experimental.find.updates` | GET /api/experimental/find/updates | 0 | 1 | 1 |
| `websearch.providers` | GET /api/websearch/provider | 0 | 0 | 3 |
| `websearch.query` | POST /api/websearch | 0 | 0 | 0 |
| `experimental.usage.limits` | GET /api/experimental/usage/limits | 1 | 0 | 4 |
| `experimental.orchestration.runs` | GET /api/experimental/orchestration/runs | 6 | 0 | 2 |
| `experimental.orchestration.run` | GET /api/experimental/orchestration/run/{runID} | 2 | 0 | 0 |
| `experimental.orchestration.svg` | GET /api/experimental/orchestration/run/{runID}/svg | 0 | 0 | 1 |
| `experimental.orchestration.recovery` | GET /api/experimental/orchestration/run/{runID}/recovery | 2 | 0 | 0 |
| `experimental.orchestration.recoveryInsight` | GET /api/experimental/orchestration/run/{runID}/recovery/insight | 1 | 0 | 0 |
| `experimental.orchestration.node` | GET /api/experimental/orchestration/node/{nodeID} | 2 | 0 | 0 |
| `experimental.orchestration.blackboard` | GET /api/experimental/orchestration/blackboard | 3 | 0 | 0 |
| `experimental.orchestration.blackboardHistory` | GET /api/experimental/orchestration/blackboard/history | 1 | 0 | 0 |
| `experimental.orchestration.artifacts` | GET /api/experimental/orchestration/artifacts | 5 | 0 | 0 |
| `experimental.orchestration.artifactLineage` | GET /api/experimental/orchestration/artifact/{artifactID}/lineage | 1 | 0 | 0 |
| `experimental.orchestration.artifactPreview` | GET /api/experimental/orchestration/artifact/{artifactID}/preview | 1 | 0 | 0 |
| `experimental.orchestration.artifactVerify` | POST /api/experimental/orchestration/artifact/{artifactID}/verify | 1 | 0 | 0 |
| `experimental.orchestration.artifactRegenerate` | POST /api/experimental/orchestration/artifact/{artifactID}/regenerate | 2 | 0 | 0 |
| `experimental.orchestration.artifactRemove` | POST /api/experimental/orchestration/artifact/{artifactID}/remove | 1 | 0 | 0 |
| `experimental.orchestration.diagnostics` | GET /api/experimental/orchestration/diagnostics | 1 | 0 | 0 |
| `experimental.orchestration.capabilities` | GET /api/experimental/orchestration/capabilities | 3 | 0 | 0 |
| `experimental.orchestration.why` | GET /api/experimental/orchestration/why | 3 | 0 | 1 |
| `experimental.orchestration.steer` | POST /api/experimental/orchestration/why/steer | 3 | 0 | 0 |
| `experimental.orchestration.context` | GET /api/experimental/orchestration/context | 13 | 0 | 1 |
| `experimental.orchestration.memory` | GET /api/experimental/orchestration/memory | 2 | 0 | 0 |
| `experimental.orchestration.tasks` | GET /api/experimental/orchestration/run/{runID}/tasks | 2 | 0 | 0 |
| `experimental.orchestration.cancelTask` | POST /api/experimental/orchestration/task/cancel | 0 | 0 | 0 |
| `experimental.orchestration.recoveryHistory` | GET /api/experimental/orchestration/recovery/history | 2 | 0 | 0 |
| `experimental.knowledge.status` | GET /api/experimental/knowledge/status | 1 | 0 | 0 |
| `experimental.knowledge.search` | GET /api/experimental/knowledge/search | 1 | 0 | 0 |
| `experimental.knowledge.read` | GET /api/experimental/knowledge/read | 1 | 0 | 0 |
| `experimental.knowledge.source` | POST /api/experimental/knowledge/source | 1 | 0 | 0 |
| `experimental.knowledge.forget` | POST /api/experimental/knowledge/forget | 1 | 0 | 0 |
| `experimental.learning.status` | GET /api/experimental/learning/status | 3 | 0 | 0 |
| `experimental.learning.entries` | GET /api/experimental/learning/entries | 3 | 0 | 0 |
| `experimental.learning.control` | POST /api/experimental/learning/job | 1 | 0 | 0 |
| `experimental.learning.pause` | POST /api/experimental/learning/pause | 2 | 0 | 0 |
| `experimental.learning.correct` | POST /api/experimental/learning/correct | 1 | 0 | 0 |
| `experimental.learning.teach` | POST /api/experimental/learning/teach | 1 | 0 | 0 |
| `experimental.learning.procedures` | GET /api/experimental/learning/procedures | 3 | 0 | 0 |
| `experimental.learning.procedure` | GET /api/experimental/learning/procedure | 2 | 0 | 0 |
| `experimental.learning.procedureAction` | POST /api/experimental/learning/procedure | 2 | 0 | 0 |
| `experimental.learning.consolidate` | POST /api/experimental/learning/consolidate | 1 | 0 | 0 |
| `experimental.evolution.missions` | GET /api/experimental/evolve/missions | 2 | 0 | 0 |
| `experimental.evolution.open` | POST /api/experimental/evolve/mission | 2 | 0 | 0 |
| `experimental.evolution.authorize` | POST /api/experimental/evolve/mission/authorize | 1 | 0 | 0 |
| `experimental.evolution.cancel` | POST /api/experimental/evolve/mission/cancel | 1 | 0 | 0 |
| `experimental.evolution.start` | POST /api/experimental/evolve/mission/start | 1 | 0 | 0 |
| `experimental.evolution.steer` | POST /api/experimental/evolve/mission/steer | 1 | 0 | 0 |
| `experimental.evolution.steps` | GET /api/experimental/evolve/mission/{id}/steps | 2 | 0 | 0 |
| `experimental.evolution.pause` | POST /api/experimental/evolve/mission/pause | 1 | 0 | 0 |
| `experimental.evolution.reauthorize` | POST /api/experimental/evolve/mission/reauthorize | 1 | 0 | 0 |
| `experimental.evolution.launch` | POST /api/experimental/evolve/mission/launch | 1 | 0 | 0 |
| `experimental.evolution.stopRuntime` | POST /api/experimental/evolve/mission/runtime/stop | 1 | 0 | 0 |
| `experimental.evolution.runtimeStatus` | GET /api/experimental/evolve/mission/{id}/runtime | 1 | 0 | 0 |
| `experimental.evolution.run` | POST /api/experimental/evolve/mission/run | 1 | 0 | 0 |
| `experimental.evolution.build` | POST /api/experimental/evolve/mission/build | 1 | 0 | 0 |
| `experimental.evolution.changes` | GET /api/experimental/evolve/mission/{id}/changes | 1 | 0 | 0 |
| `experimental.evolution.syncPreview` | GET /api/experimental/evolve/mission/{id}/sync | 1 | 0 | 0 |
| `experimental.evolution.sync` | POST /api/experimental/evolve/mission/sync | 1 | 0 | 0 |
| `experimental.evolution.checkpoints` | GET /api/experimental/evolve/mission/{id}/checkpoints | 1 | 0 | 0 |
| `experimental.evolution.checkpoint` | POST /api/experimental/evolve/mission/checkpoint | 1 | 0 | 0 |
| `experimental.evolution.restore` | POST /api/experimental/evolve/mission/restore | 1 | 0 | 0 |
| `experimental.evolution.diagnostics` | GET /api/experimental/evolve/mission/{id}/diagnostics | 1 | 0 | 0 |
| `experimental.evolution.repair` | POST /api/experimental/evolve/mission/repair | 1 | 0 | 0 |
| `experimental.evolution.verify` | POST /api/experimental/evolve/mission/verify | 1 | 0 | 0 |
| `experimental.evolution.verification` | GET /api/experimental/evolve/mission/{id}/verification | 1 | 0 | 0 |
| `experimental.evolution.compare` | GET /api/experimental/evolve/compare/{first}/{second} | 1 | 0 | 0 |
| `experimental.evolution.releasePreview` | GET /api/experimental/evolve/mission/{id}/release-preview | 1 | 0 | 0 |
| `experimental.evolution.approve` | POST /api/experimental/evolve/mission/approve | 1 | 0 | 0 |
| `experimental.evolution.resumeRelease` | POST /api/experimental/evolve/release/resume | 1 | 0 | 0 |
| `experimental.evolution.abandonRelease` | POST /api/experimental/evolve/release/abandon | 1 | 0 | 0 |
| `experimental.evolution.history` | GET /api/experimental/evolve/history | 1 | 0 | 0 |
| `experimental.evolution.rollbackPreview` | GET /api/experimental/evolve/release/{id}/rollback-preview | 1 | 0 | 0 |
| `experimental.evolution.rollback` | POST /api/experimental/evolve/rollback | 1 | 0 | 0 |
| `experimental.evolution.releases` | GET /api/experimental/evolve/mission/{id}/releases | 1 | 0 | 0 |
| `experimental.control.halt` | GET /api/experimental/control/halt | 2 | 0 | 0 |
| `experimental.control.stop` | POST /api/experimental/control/stop | 2 | 0 | 2 |
| `experimental.control.resume` | POST /api/experimental/control/resume | 2 | 0 | 0 |
| `experimental.control.stops` | GET /api/experimental/control/stops | 1 | 0 | 0 |
| `experimental.control.backups` | GET /api/experimental/control/backups | 1 | 0 | 0 |
| `experimental.control.backup` | POST /api/experimental/control/backup | 1 | 0 | 0 |
| `experimental.control.verifyBackup` | POST /api/experimental/control/backup/verify | 1 | 0 | 0 |
| `experimental.control.rehearseBackup` | POST /api/experimental/control/backup/rehearse | 1 | 0 | 0 |
| `experimental.control.restorePreview` | GET /api/experimental/control/backup/{id}/restore-preview | 1 | 0 | 0 |
| `experimental.control.restore` | POST /api/experimental/control/backup/restore | 1 | 0 | 2 |
| `experimental.control.exportData` | POST /api/experimental/control/export | 1 | 0 | 0 |
| `experimental.control.importStage` | POST /api/experimental/control/import/stage | 1 | 0 | 0 |
| `experimental.control.importApply` | POST /api/experimental/control/import/apply | 1 | 0 | 0 |
| `experimental.control.forgetPreview` | GET /api/experimental/control/forget/{projectID} | 1 | 0 | 0 |
| `experimental.control.forget` | POST /api/experimental/control/forget | 1 | 0 | 1 |
| `experimental.control.tombstones` | GET /api/experimental/control/tombstones | 1 | 0 | 0 |
| `experimental.control.connectivity` | GET /api/experimental/control/connectivity | 1 | 0 | 0 |
| `experimental.control.checkConnectivity` | POST /api/experimental/control/connectivity/check | 1 | 0 | 0 |
| `experimental.control.setOffline` | POST /api/experimental/control/connectivity/offline | 1 | 0 | 0 |
| `experimental.control.decideDeferred` | POST /api/experimental/control/connectivity/deferred | 0 | 0 | 0 |
| `experimental.control.audit` | GET /api/experimental/control/audit | 1 | 0 | 0 |
| `experimental.control.verifyAudit` | GET /api/experimental/control/audit/verify | 1 | 0 | 0 |
| `experimental.control.health` | GET /api/experimental/control/health | 2 | 0 | 1 |
| `experimental.control.system` | GET /api/experimental/control/system | 1 | 0 | 2 |
| `experimental.control.repair` | POST /api/experimental/control/health/repair | 1 | 0 | 0 |
| `experimental.control.diagnostics` | POST /api/experimental/control/diagnostics | 1 | 0 | 0 |
| `experimental.context.inspector` | GET /api/experimental/context/inspector | 2 | 0 | 0 |
| `experimental.context.read` | GET /api/experimental/context/read | 6 | 0 | 3 |
| `experimental.context.export` | GET /api/experimental/context/export | 2 | 0 | 3 |
| `experimental.context.revise` | POST /api/experimental/context/revise | 0 | 0 | 0 |
| `experimental.context.correct` | POST /api/experimental/context/correct | 2 | 0 | 0 |
| `experimental.context.pin` | POST /api/experimental/context/pin | 3 | 0 | 2 |
| `experimental.intelligence.project` | GET /api/experimental/intelligence/project | 1 | 0 | 0 |
| `experimental.intelligence.apps.list` | GET /api/experimental/intelligence/apps | 1 | 0 | 0 |
| `experimental.intelligence.apps.runtime` | GET /api/experimental/intelligence/apps/runtime | 1 | 0 | 0 |
| `experimental.intelligence.apps.connect` | POST /api/experimental/intelligence/apps/connect | 1 | 0 | 0 |
| `experimental.intelligence.apps.test` | POST /api/experimental/intelligence/apps/test | 1 | 0 | 0 |
| `experimental.intelligence.apps.disconnect` | POST /api/experimental/intelligence/apps/disconnect | 1 | 0 | 0 |
| `experimental.intelligence.github.overview` | GET /api/experimental/intelligence/github | 1 | 0 | 0 |
| `experimental.intelligence.github.contract` | GET /api/experimental/intelligence/github/contract | 1 | 0 | 0 |
| `experimental.intelligence.github.login` | POST /api/experimental/intelligence/github/login | 1 | 0 | 0 |
| `experimental.intelligence.github.loginPoll` | POST /api/experimental/intelligence/github/login/poll | 1 | 0 | 0 |
| `experimental.intelligence.github.logout` | POST /api/experimental/intelligence/github/logout | 1 | 0 | 0 |
| `experimental.intelligence.web.list` | GET /api/experimental/intelligence/web | 1 | 0 | 0 |
| `experimental.intelligence.web.bind` | POST /api/experimental/intelligence/web/bind | 1 | 0 | 0 |
| `experimental.intelligence.web.unbind` | POST /api/experimental/intelligence/web/unbind | 1 | 0 | 0 |
| `experimental.intelligence.web.login` | POST /api/experimental/intelligence/web/login | 1 | 0 | 0 |
| `experimental.intelligence.setup.plan` | GET /api/experimental/intelligence/setup | 1 | 0 | 0 |
| `experimental.intelligence.setup.apply` | POST /api/experimental/intelligence/setup/apply | 1 | 0 | 0 |
| `experimental.intelligence.mode.get` | GET /api/experimental/intelligence/mode | 1 | 0 | 0 |
| `experimental.intelligence.mode.set` | POST /api/experimental/intelligence/mode | 1 | 0 | 0 |
| `experimental.intelligence.packs.assess` | GET /api/experimental/intelligence/packs | 1 | 0 | 0 |
| `experimental.gateway.status` | GET /api/experimental/gateway | 4 | 0 | 0 |
| `experimental.gateway.usage` | GET /api/experimental/gateway/usage | 1 | 0 | 0 |
| `experimental.gateway.setup` | POST /api/experimental/gateway/setup | 1 | 0 | 0 |
| `experimental.gateway.service` | POST /api/experimental/gateway/service | 1 | 0 | 0 |
| `experimental.gateway.refresh` | POST /api/experimental/gateway/refresh | 1 | 0 | 0 |
| `experimental.gateway.key` | POST /api/experimental/gateway/key | 3 | 0 | 0 |
| `experimental.gateway.import` | POST /api/experimental/gateway/import | 2 | 0 | 0 |
| `experimental.gateway.account` | POST /api/experimental/gateway/account | 2 | 0 | 0 |
| `experimental.gateway.signin` | POST /api/experimental/gateway/signin | 1 | 0 | 0 |
| `experimental.gateway.finish` | POST /api/experimental/gateway/signin/finish | 1 | 0 | 0 |
| `experimental.flag.get` | GET /api/experimental/flag | 0 | 0 | 11 |
| `experimental.flag.state` | GET /api/experimental/flag/state | 1 | 0 | 4 |
| `experimental.harness.snapshot` | GET /api/experimental/harness/snapshot | 2 | 0 | 1 |
| `experimental.harness.asks` | GET /api/experimental/harness/asks | 3 | 0 | 1 |
| `config.get` | GET /api/config | 14 | 4 | 15 |
| `config.shells` | GET /api/config/shell | 0 | 0 | 2 |
| `experimental.config.update` | PATCH /api/experimental/config | 12 | 1 | 7 |

## Tables (76 declared)

| Table | Declared in | Writers | Readers |
| --- | --- | --- | --- |
| `account` | `core/src/account/sql.ts` | **none** | **none** |
| `account_state` | `core/src/account/sql.ts` | **none** | **none** |
| `artifact` | `core/src/artifact/sql.ts` | `core/src/artifact.ts`, `protocol/src/groups/artifact.ts` | `core/src/artifact.ts` |
| `artifact_registry` | `core/src/artifact/sql.ts` | `core/src/artifact/registry.ts` | `core/src/artifact/registry.ts`, `core/src/session/context-workspace.ts` |
| `automation` | `core/src/automation/sql.ts` | `core/src/automation.ts`, `core/src/session/projector.ts`, `protocol/src/groups/automation.ts` | `core/src/automation.ts`, `core/src/session/projector.ts`, `core/src/tool/plugin/automation.ts` |
| `blackboard_entry` | `core/src/orchestration/sql.ts` | `core/src/orchestration/blackboard.ts` | `core/src/artifact/registry.ts`, `core/src/orchestration/blackboard.ts` |
| `blob` | `core/src/session/sql.ts` | `protocol/src/groups/blob.ts` | `core/src/session/blob.ts` |
| `blob` | `desktop/src/main/storage/schema.ts` | `desktop/src/main/storage/drafts.ts`, `protocol/src/groups/blob.ts` | `desktop/src/main/storage/drafts.ts` |
| `blob_ref` | `core/src/session/sql.ts` | `core/src/session/blob.ts` | `core/src/session/blob.ts` |
| `blob_ref_v2` | `core/src/session/sql.ts` | `core/src/session/blob.ts` | `core/src/blob-store.ts`, `core/src/session/blob.ts` |
| `blob_v2` | `core/src/blob-store/sql.ts` | `core/src/blob-store.ts`, `core/src/session/blob.ts` | `core/src/blob-store.ts`, `core/src/session/blob.ts` |
| `budget_entry` | `core/src/budget/sql.ts` | `core/src/budget/ledger.ts` | `core/src/budget/ledger.ts` |
| `change_record` | `core/src/change/sql.ts` | `core/src/change/record.ts` | `core/src/change/record.ts` |
| `codemode_repl_blob` | `core/src/codemode/sql.ts` | `core/src/codemode/repl.ts` | `core/src/codemode/repl.ts` |
| `codemode_repl_blob_ref` | `core/src/codemode/sql.ts` | `core/src/codemode/repl.ts` | `core/src/codemode/repl.ts` |
| `codemode_repl_session` | `core/src/codemode/sql.ts` | `core/src/codemode/repl.ts` | `core/src/codemode/repl.ts` |
| `context_mission` | `core/src/session/sql.ts` | `core/src/session/context-workspace.ts` | `core/src/session/context-workspace.ts` |
| `control_account` | `core/src/account/sql.ts` | **none** | **none** |
| `credential` | `core/src/credential/sql.ts` | `core/src/credential.ts`, `protocol/src/groups/credential.ts` | `core/src/credential.ts` |
| `document` | `desktop/src/main/storage/schema.ts` | `desktop/src/main/storage/drafts.ts` | `app/src/runtime/plugin/pane-drag.tsx`, `app/src/home/sessions/controller.tsx`, `ui/src/context/focus-rescue.tsx` +1 |
| `env_secret` | `core/src/env-secret/sql.ts` | `core/src/env-secret.ts` | `core/src/env-secret.ts` |
| `event` | `core/src/event/sql.ts` | `core/src/bus.ts` | `core/src/bus.ts`, `core/src/orchestration/ledger.ts`, `core/src/session/stats.ts` +1 |
| `event_sequence` | `core/src/event/sql.ts` | `core/src/bus.ts` | `core/src/bus.ts` |
| `evolution_mission` | `core/src/evolution/sql.ts` | `core/src/evolution/mission.ts` | `core/src/evolution/mission.ts` |
| `evolution_release` | `core/src/evolution/sql.ts` | `core/src/evolution/release.ts` | `core/src/evolution/release.ts` |
| `evolution_release_lock` | `core/src/evolution/sql.ts` | `core/src/evolution/release.ts` | `core/src/evolution/release.ts` |
| `evolution_step` | `core/src/evolution/sql.ts` | `core/src/evolution/development.ts` | `core/src/evolution/development.ts` |
| `evolution_verification` | `core/src/evolution/sql.ts` | `core/src/evolution/verification.ts` | `core/src/evolution/verification.ts` |
| `failure_record` | `core/src/orchestration/sql.ts` | `core/src/orchestration/ledger.ts` | `core/src/orchestration/ledger.ts`, `core/src/session/context-workspace.ts` |
| `harness_version` | `core/src/version/sql.ts` | `core/src/version/record.ts`, `scripts/harness-version.ts` | `core/src/version/record.ts`, `scripts/harness-version.ts` |
| `instruction_blob` | `core/src/session/sql.ts` | `core/src/session/instruction-state.ts` | `core/src/session/context-usage.ts`, `core/src/session/instruction-state.ts` |
| `instruction_entry` | `core/src/session/sql.ts` | `core/src/session/instruction-entry.ts` | `core/src/session/instruction-entry.ts` |
| `instruction_state` | `core/src/session/sql.ts` | `core/src/session/instruction-state.ts` | `core/src/session/context-usage.ts`, `core/src/session/cwd-instructions.ts`, `core/src/session/instruction-state.ts` |
| `job` | `core/src/job/sql.ts` | `core/src/job.ts` | `core/src/job.ts`, `core/src/session/runner/llm.ts`, `core/src/job/list.ts` |
| `keel_procedure` | `core/src/learning/sql.ts` | `core/src/learning/procedures.ts` | `core/src/learning/procedures.ts` |
| `keel_procedure_eval` | `core/src/learning/sql.ts` | `core/src/learning/procedures.ts` | `core/src/learning/procedures.ts` |
| `knowledge_chunk` | `core/src/knowledge/sql.ts` | `core/src/knowledge/index.ts` | `core/src/knowledge/index.ts` |
| `knowledge_document` | `core/src/knowledge/sql.ts` | `core/src/knowledge/index.ts` | `core/src/knowledge/index.ts` |
| `knowledge_source` | `core/src/knowledge/sql.ts` | `core/src/knowledge/index.ts` | `core/src/knowledge/index.ts` |
| `knowledge_tombstone` | `core/src/knowledge/sql.ts` | `core/src/knowledge/index.ts` | `core/src/knowledge/index.ts` |
| `kv` | `core/src/kv/sql.ts` | `core/src/kv.ts`, `core/src/video-generation.ts`, `core/src/session/search-index.ts` +1 | `core/src/kv.ts`, `core/src/session/search-index.ts` |
| `learning_job` | `core/src/learning/sql.ts` | `core/src/learning/service.ts` | `core/src/learning/service.ts` |
| `machine` | `core/src/machine/sql.ts` | `core/src/machine/machines.ts` | `core/src/machine/machines.ts` |
| `memory_entry` | `core/src/memory/sql.ts` | `core/src/memory/store.ts` | `core/src/memory/store.ts`, `scripts/measure.ts` |
| `operation_ledger` | `core/src/orchestration/sql.ts` | `core/src/orchestration/kernel.ts` | `core/src/orchestration/kernel.ts`, `core/src/session/context-workspace.ts` |
| `orchestration_lesson` | `core/src/orchestration/sql.ts` | `core/src/orchestration/ledger.ts` | `core/src/orchestration/ledger.ts`, `core/src/session/context-workspace.ts`, `scripts/scout-tick.ts` |
| `orchestration_lock` | `core/src/orchestration/sql.ts` | `core/src/orchestration/ledger.ts` | `core/src/orchestration/ledger.ts` |
| `orchestration_node` | `core/src/orchestration/sql.ts` | `core/src/orchestration/ledger.ts` | `core/src/chain/handoff.ts`, `core/src/harness/snapshot.ts`, `core/src/budget/ledger.ts` +4 |
| `orchestration_run` | `core/src/orchestration/sql.ts` | `core/src/orchestration/ledger.ts` | `core/src/chain/handoff.ts`, `core/src/harness/snapshot.ts`, `core/src/orchestration/ledger.ts` +5 |
| `orchestration_signoff` | `core/src/orchestration/sql.ts` | `core/src/orchestration/ledger.ts` | `core/src/orchestration/ledger.ts` |
| `orchestration_work_order` | `core/src/orchestration/sql.ts` | `core/src/orchestration/ledger.ts` | `core/src/orchestration/ledger.ts` |
| `permission` | `core/src/permission/sql.ts` | `core/src/permission/saved.ts` | `core/src/permission/saved.ts` |
| `plugin` | `desktop/src/main/storage/schema.ts` | `desktop/src/main/plugin/manager.ts`, `core/src/plugin/supervisor.ts`, `server/src/handlers/plugin.ts` +2 | `tui/src/config/keybind.ts`, `plugin/src/runtime.ts`, `desktop/src/main/storage/migration.gen.ts` +1 |
| `policy_decision` | `core/src/policy/sql.ts` | `core/src/policy/log.ts` | `core/src/policy/log.ts` |
| `project` | `core/src/project/sql.ts` | `core/src/project.ts`, `core/src/project/sql.ts`, `core/src/project/icon.ts` +1 | `core/src/env-secret.ts`, `core/src/project.ts`, `core/src/worktree.ts` +5 |
| `project_directory` | `core/src/project/sql.ts` | **none** | `core/src/control/forget.ts` |
| `recovery_issue` | `core/src/orchestration/sql.ts` | `core/src/orchestration/ledger.ts` | `core/src/orchestration/ledger.ts` |
| `registry_hold` | `core/src/registry/sql.ts` | `core/src/registry/registry.ts` | `core/src/registry/registry.ts` |
| `runtime_operation` | `core/src/runtime/sql.ts` | `core/src/runtime/scheduler.ts` | `core/src/runtime/scheduler.ts`, `core/src/knowledge/index.ts` |
| `session_block` | `core/src/session/sql.ts` | `core/src/session/projector.ts` | `core/src/harness/snapshot.ts`, `core/src/session/block.ts`, `core/src/session/runner/llm.ts` |
| `session_clause` | `core/src/session/sql.ts` | `core/src/session/projector.ts` | `core/src/harness/snapshot.ts`, `core/src/session/clause.ts`, `core/src/session/context-workspace.ts` +1 |
| `session_inbox` | `core/src/session/sql.ts` | `core/src/job.ts`, `core/src/session/inbox.ts`, `core/src/session/synthetic.ts` | `core/src/automation.ts`, `core/src/session/inbox.ts`, `core/src/session/execution/restart.ts` |
| `session_message` | `core/src/session/sql.ts` | `core/src/session/transfer.ts`, `core/src/session/projector.ts` | `core/src/session.ts`, `core/src/session/context-usage.ts`, `core/src/session/diff.ts` +16 |
| `session_part` | `core/src/session/sql.ts` | `core/src/session/projector.ts` | `core/src/session/history.ts`, `core/src/session/projector.ts`, `core/src/session/execution/restart.ts` +3 |
| `session_v2` | `core/src/session/sql.ts` | `core/src/identity-stamp.ts`, `core/src/session/cwd-store.ts`, `core/src/session/store.ts` +2 | `core/src/identity-stamp.ts`, `core/src/bus.ts`, `core/src/job.ts` +25 |
| `session_view_state` | `core/src/runtime/sql.ts` | `core/src/runtime/view-state.ts` | `core/src/runtime/view-state.ts` |
| `skill_clash` | `core/src/registry/sql.ts` | `core/src/registry/registry.ts` | `core/src/registry/registry.ts` |
| `skill_load` | `core/src/skill-pool/sql.ts` | `core/src/skill-pool/pool.ts` | `core/src/chain/handoff.ts`, `core/src/skill-pool/pool.ts`, `core/src/orchestration/keel-service.ts` +2 |
| `skill_performance` | `core/src/skill-pool/sql.ts` | `core/src/orchestration/keel-service.ts` | `core/src/orchestration/keel-service.ts` |
| `skill_registry` | `core/src/skill-pool/sql.ts` | `core/src/skill-pool/pool.ts` | `core/src/skill-pool/pool.ts` |
| `space` | `core/src/space/sql.ts` | `core/src/space.ts` | `core/src/space.ts` |
| `state` | `desktop/src/main/storage/schema.ts` | `core/src/job.ts`, `core/src/control/connectivity.ts`, `core/src/harness/feed.ts` +11 | `core/src/artifact.ts`, `core/src/command.ts`, `core/src/integration.ts` +12 |
| `task_state_machine` | `core/src/orchestration/sql.ts` | `core/src/orchestration/ledger.ts`, `core/src/orchestration/kernel.ts` | `core/src/orchestration/kernel.ts`, `core/src/session/context-workspace.ts` |
| `verification_evidence` | `core/src/orchestration/sql.ts` | `core/src/orchestration/evidence.ts` | `core/src/learning/service.ts`, `core/src/orchestration/evidence.ts`, `core/src/orchestration/keel-service.ts` +3 |
| `workspace` | `core/src/workspace/sql.ts` | `core/src/workspace.ts` | `core/src/workspace.ts`, `core/src/tool/plugin/blackboard.ts`, `app/src/runtime/i18n/en.ts` |
| `worktree` | `core/src/worktree/sql.ts` | `core/src/project.ts`, `core/src/worktree.ts` | `core/src/project.ts`, `core/src/worktree.ts` |

## Events (110)

| Event | Kind | Publishers | Consumers |
| --- | --- | --- | --- |
| `command.executed` | ephemeral | ? | ? |
| `control.backup.changed` | ephemeral | `core/src/control/backup.ts` | `client/src/effect/api/api.ts` |
| `control.connectivity.changed` | ephemeral | `core/src/control/connectivity.ts` | `client/src/effect/api/api.ts` |
| `control.halt.changed` | ephemeral | `core/src/control/stop-all.ts` | `tui/src/companion/activity.ts`, `tui/src/feature-plugins/system/companion.tsx` +1 |
| `control.stop.finished` | ephemeral | `core/src/control/stop-all.ts` | `tui/src/companion/activity.ts`, `tui/src/feature-plugins/system/companion.tsx` +1 |
| `evolution.mission.changed` | ephemeral | `core/src/evolution/mission.ts` | `tui/src/companion/activity.ts`, `tui/src/feature-plugins/system/evolution.tsx` +3 |
| `evolution.release.changed` | ephemeral | `core/src/evolution/release.ts` | `tui/src/companion/activity.ts`, `tui/src/feature-plugins/system/evolution.tsx` +1 |
| `evolution.step.changed` | ephemeral | `core/src/evolution/development.ts` | `tui/src/companion/activity.ts`, `tui/src/feature-plugins/system/evolution.tsx` +1 |
| `experimental.mcp.event` | ephemeral | `core/src/mcp/index.ts` | `client/src/effect/api/api.ts` |
| `experimental.mcp.subscription.changed` | ephemeral | `core/src/mcp/index.ts` | ? |
| `global.disposed` | ephemeral | ? | ? |
| `harness.action.decided` | ephemeral | `core/src/policy/log.ts` | `tui/src/feature-plugins/system/storybook/harness-visuals.tsx`, `tui/src/feature-plugins/sidebar/orchestration-motion.ts` +2 |
| `harness.automation.ran` | ephemeral | `core/src/automation.ts` | `client/src/effect/api/api.ts` |
| `harness.budget.threshold` | ephemeral | `core/src/plugin/budget.ts` | `core/src/harness/snapshot.ts`, `tui/src/feature-plugins/system/storybook/harness-visuals.tsx` +3 |
| `harness.change.recorded` | ephemeral | `core/src/change/record.ts` | `tui/src/feature-plugins/sidebar/orchestration-motion.ts`, `client/src/effect/api/api.ts` |
| `harness.laptop.control` | ephemeral | `core/src/orchestration/laptop/plugin.ts` | `client/src/effect/api/api.ts` |
| `harness.skill.admitted` | ephemeral | `core/src/skill-pool/pool.ts` | `client/src/effect/api/api.ts` |
| `harness.skill.loaded` | ephemeral | `core/src/skill-pool/pool.ts` | `tui/src/feature-plugins/system/storybook/harness-visuals.tsx`, `tui/src/feature-plugins/sidebar/orchestration-motion.ts` +1 |
| `harness.updated` | ephemeral | `core/src/worktree.ts`, `core/src/harness/snapshot.ts` | `tui/src/feature-plugins/system/snapshot.tsx`, `tui/src/feature-plugins/system/needs-you.tsx` +4 |
| `harness.verdict.recorded` | ephemeral | `core/src/orchestration/run.ts` | `tui/src/feature-plugins/sidebar/orchestration-motion.ts`, `client/src/effect/api/api.ts` |
| `harness.version.recorded` | ephemeral | `core/src/version/record.ts` | `client/src/effect/api/api.ts` |
| `installation.update-available` | ephemeral | `server/src/process.ts` | `tui/src/context/update-notification.tsx`, `client/src/effect/api/api.ts` |
| `installation.updated` | ephemeral | `server/src/process.ts` | `tui/src/context/update-notification.tsx`, `client/src/effect/api/api.ts` |
| `learning.job.changed` | ephemeral | `core/src/learning/service.ts` | `tui/src/companion/activity.ts`, `client/src/effect/api/api.ts` |
| `learning.procedure.changed` | ephemeral | `core/src/learning/procedures.ts` | `tui/src/companion/activity.ts`, `client/src/effect/api/api.ts` |
| `location.shutdown` | ephemeral | `core/src/location-lifecycle.ts` | `cli/src/acp/sessions.ts`, `client/src/solid/data.ts` +1 |
| `lsp.updated` | ephemeral | ? | ? |
| `mcp.resources.changed` | ephemeral | ? | `client/src/solid/data.ts`, `client/src/effect/api/api.ts` +1 |
| `mcp.status.changed` | ephemeral | `core/src/mcp/index.ts` | `client/src/solid/data.ts`, `client/src/effect/api/api.ts` |
| `mcp.tools.changed` | ephemeral | `core/src/mcp/index.ts` | `core/src/tool/mcp.ts` |
| `message.part.delta` | ephemeral | ? | ? |
| `persistent-pty.added` | ephemeral | `core/src/persistent-pty/index.ts` | `tui/src/context/session-terminals.tsx`, `client/src/effect/api/api.ts` +1 |
| `persistent-pty.removed` | ephemeral | `core/src/persistent-pty/index.ts` | `tui/src/context/session-terminals.tsx`, `client/src/effect/api/api.ts` +1 |
| `persistent-pty.updated` | ephemeral | `core/src/plugin.ts`, `core/src/persistent-pty/index.ts` +1 | `tui/src/context/session-terminals.tsx`, `client/src/effect/api/api.ts` +2 |
| `runtime.operation.changed` | ephemeral | `core/src/runtime/scheduler.ts` | `tui/src/feature-plugins/system/runtime.tsx`, `client/src/effect/api/api.ts` |
| `runtime.view.changed` | ephemeral | `core/src/runtime/view-state.ts` | `tui/src/component/session-frame.tsx`, `client/src/effect/api/api.ts` |
| `server.connected` | ephemeral | ? | `protocol/src/groups/event.ts`, `server/src/handlers/event.ts` +43 |
| `session.agent.selected` | durable | `core/src/session/message-updater.ts`, `core/src/session/session.ts` | `core/src/session/message-updater.ts`, `cli/src/acp/sessions.ts` +7 |
| `session.archived` | durable | `core/src/session/session.ts` | `core/src/push/watcher.ts`, `core/src/session/message-updater.ts` +8 |
| `session.capability.blocked` | durable | `core/src/session/block.ts` | `core/src/harness/snapshot.ts`, `core/src/session/message-updater.ts` +5 |
| `session.capability.resolved` | durable | `core/src/session/block.ts` | `core/src/harness/snapshot.ts`, `core/src/session/message-updater.ts` +16 |
| `session.clause.updated` | durable | `core/src/artifact.ts`, `core/src/command.ts` +9 | `core/src/harness/snapshot.ts`, `core/src/session/message-updater.ts` +5 |
| `session.compaction.delta` | ephemeral | `core/src/session/compaction.ts`, `core/src/session/runner/publish-stream-event.ts` | `cli/src/acp/translate.ts`, `tui/src/mini/stream-v2.transport.ts` +3 |
| `session.compaction.ended` | durable | `core/src/session/session.ts`, `core/src/session/compaction.ts` +2 | `core/src/harness/snapshot.ts`, `core/src/session/message-updater.ts` +10 |
| `session.compaction.failed` | durable | `core/src/session/execution.ts`, `core/src/session/compaction.ts` +3 | `core/src/session/message-updater.ts`, `core/src/plugin/warming.ts` +17 |
| `session.compaction.started` | durable | `core/src/session/execution.ts`, `core/src/session/session.ts` +2 | `core/src/session/message-updater.ts`, `cli/src/acp/compaction.ts` +11 |
| `session.continued` | durable | `core/src/plugin/session-rollover.ts` | `core/src/session/message-updater.ts`, `core/src/plugin/goal.ts` +4 |
| `session.created` | durable | `core/src/form.ts`, `core/src/pty.ts` +3 | `core/src/bus.ts`, `core/src/session/message-updater.ts` +15 |
| `session.deleted` | durable | `core/src/pty.ts`, `core/src/session.ts` +1 | `core/src/bus.ts`, `core/src/push/watcher.ts` +34 |
| `session.diff` | ephemeral | ? | `protocol/src/groups/session.ts`, `server/src/handlers/session.ts` |
| `session.error` | ephemeral | ? | `core/src/file-access.ts`, `core/src/generate.ts` +49 |
| `session.execution.failed` | durable | `core/src/session/execution.ts`, `core/src/session/compaction.ts` +3 | `core/src/push/watcher.ts`, `core/src/harness/snapshot.ts` +26 |
| `session.execution.interrupted` | durable | `core/src/session/execution.ts` | `core/src/push/watcher.ts`, `core/src/harness/snapshot.ts` +17 |
| `session.execution.started` | durable | `core/src/session/execution.ts`, `core/src/session/session.ts` +2 | `core/src/harness/snapshot.ts`, `core/src/session/message-updater.ts` +16 |
| `session.execution.succeeded` | durable | `core/src/session/execution.ts` | `core/src/push/watcher.ts`, `core/src/harness/snapshot.ts` +21 |
| `session.forked` | durable | `core/src/session.ts` | `core/src/bus.ts`, `core/src/session/message-updater.ts` +2 |
| `session.idle` | ephemeral | ? | `app/src/voice/call.ts`, `client/src/effect/api/api.ts` |
| `session.inbox.cancelled` | durable | `core/src/session/inbox.ts` | `core/src/session/message-updater.ts`, `cli/src/acp/translate.ts` +8 |
| `session.inbox.delivered` | durable | `core/src/session/inbox.ts` | `core/src/session/message-updater.ts`, `cli/src/run/noninteractive.ts` +9 |
| `session.inbox.delivery.changed` | durable | `core/src/session/inbox.ts` | `core/src/session/message-updater.ts`, `tui/src/mini/stream-v2.transport.ts` +5 |
| `session.inbox.enqueued` | durable | `core/src/session/inbox.ts` | `core/src/push/watcher.ts`, `core/src/session/message-updater.ts` +12 |
| `session.instructions.updated` | durable | `core/src/session/instruction-state.ts` | `core/src/session/message-updater.ts`, `tui/src/routes/session/rows.ts` +3 |
| `session.message.content.updated` | durable | ? | `core/src/session/message-updater.ts`, `client/src/effect/api/api.ts` +1 |
| `session.metadata.updated` | durable | `core/src/session/session.ts` | `core/src/session/message-updater.ts`, `client/src/solid/data.ts` +2 |
| `session.model.selected` | durable | `core/src/session/message-updater.ts`, `core/src/session/session.ts` | `core/src/session/message-updater.ts`, `cli/src/acp/sessions.ts` +9 |
| `session.moved` | durable | ? | `core/src/bus.ts`, `core/src/session/message-updater.ts` +16 |
| `session.permissions` | durable | `core/src/session/session.ts` | `core/src/session/message-updater.ts`, `tui/src/app.tsx` +3 |
| `session.reasoning.delta` | ephemeral | `core/src/session/compaction.ts`, `core/src/session/runner/publish-stream-event.ts` | `cli/src/acp/translate.ts`, `tui/src/routes/session/rows.ts` +5 |
| `session.reasoning.ended` | durable | `core/src/session/session.ts`, `core/src/session/compaction.ts` +2 | `core/src/session/message-updater.ts`, `cli/src/run/noninteractive.ts` +10 |
| `session.reasoning.started` | durable | `core/src/session/execution.ts`, `core/src/session/session.ts` +2 | `core/src/session/message-updater.ts`, `cli/src/run/noninteractive.ts` +10 |
| `session.renamed` | durable | `core/src/session/session.ts`, `core/src/session/title.ts` | `core/src/session/message-updater.ts`, `cli/src/acp/sessions.ts` +6 |
| `session.retry.scheduled` | durable | `core/src/session/runner/retry.ts` | `core/src/session/message-updater.ts`, `cli/src/run/noninteractive.ts` +5 |
| `session.revert.cleared` | durable | `core/src/session/revert.ts` | `core/src/session/message-updater.ts`, `app/src/shell/titlebar/sidebar-sessions.ts` +4 |
| `session.revert.committed` | durable | `core/src/session/revert.ts` | `core/src/session/message-updater.ts`, `app/src/shell/titlebar/sidebar-sessions.ts` +4 |
| `session.revert.staged` | durable | `core/src/session/revert.ts` | `core/src/session/message-updater.ts`, `app/src/shell/titlebar/sidebar-sessions.ts` +5 |
| `session.shell.ended` | durable | `core/src/session/session.ts`, `core/src/session/compaction.ts` +2 | `core/src/session/message-updater.ts`, `tui/src/mini/stream-v2.transport.ts` +6 |
| `session.shell.started` | durable | `core/src/session/execution.ts`, `core/src/session/session.ts` +2 | `core/src/session/message-updater.ts`, `tui/src/routes/session/rows.ts` +8 |
| `session.skill.activated` | durable | `core/src/session/session.ts` | `core/src/session/message-updater.ts`, `tui/src/companion/activity.ts` +3 |
| `session.status` | ephemeral | ? | `core/src/harness/snapshot.ts`, `client/src/effect/api/api.ts` +1 |
| `session.step.ended` | durable | `core/src/session/session.ts`, `core/src/session/compaction.ts` +2 | `core/src/harness/snapshot.ts`, `core/src/session/message-updater.ts` +12 |
| `session.step.failed` | durable | `core/src/session/execution.ts`, `core/src/session/compaction.ts` +3 | `core/src/harness/snapshot.ts`, `core/src/session/message-updater.ts` +23 |
| `session.step.first-token` | durable | `core/src/session/runner/publish-stream-event.ts` | `core/src/session/message-updater.ts`, `client/src/solid/data.ts` +2 |
| `session.step.started` | durable | `core/src/session/execution.ts`, `core/src/session/session.ts` +2 | `core/src/push/watcher.ts`, `core/src/session/message-updater.ts` +14 |
| `session.step.streamed` | durable | `core/src/session/runner/publish-stream-event.ts` | `core/src/session/message-updater.ts`, `core/src/plugin/warming.ts` +3 |
| `session.synthetic` | durable | `core/src/session/instructions.ts`, `core/src/session/message-updater.ts` +3 | `protocol/src/groups/session.ts`, `core/src/session/message-updater.ts` +8 |
| `session.text.delta` | ephemeral | `core/src/session/compaction.ts`, `core/src/session/runner/publish-stream-event.ts` | `cli/src/acp/translate.ts`, `tui/src/routes/session/rows.ts` +6 |
| `session.text.ended` | durable | `core/src/session/session.ts`, `core/src/session/compaction.ts` +2 | `core/src/session/message-updater.ts`, `cli/src/run/noninteractive.ts` +10 |
| `session.text.started` | durable | `core/src/session/execution.ts`, `core/src/session/session.ts` +2 | `core/src/session/message-updater.ts`, `cli/src/run/noninteractive.ts` +10 |
| `session.tool.called` | durable | `core/src/session/runner/publish-stream-event.ts` | `core/src/session/message-updater.ts`, `cli/src/run/noninteractive.ts` +7 |
| `session.tool.durable` | durable | `core/src/tool.ts` | `core/src/session/message-updater.ts`, `client/src/effect/api/api.ts` +5 |
| `session.tool.failed` | durable | `core/src/session/execution.ts`, `core/src/session/compaction.ts` +3 | `core/src/session/message-updater.ts`, `cli/src/run/noninteractive.ts` +19 |
| `session.tool.input.delta` | ephemeral | `core/src/session/compaction.ts`, `core/src/session/runner/publish-stream-event.ts` | `cli/src/run/noninteractive.ts`, `tui/src/mini/stream-v2.subagent.ts` +4 |
| `session.tool.input.ended` | durable | `core/src/session/session.ts`, `core/src/session/compaction.ts` +2 | `core/src/session/message-updater.ts`, `cli/src/run/noninteractive.ts` +8 |
| `session.tool.input.started` | durable | `core/src/session/execution.ts`, `core/src/session/session.ts` +2 | `core/src/session/message-updater.ts`, `cli/src/run/noninteractive.ts` +14 |
| `session.tool.progress` | ephemeral | `core/src/session/runner/publish-stream-event.ts` | `cli/src/run/noninteractive.ts`, `cli/src/acp/translate.ts` +6 |
| `session.tool.success` | durable | `core/src/session/runner/publish-stream-event.ts`, `core/src/session/execution/restart.ts` | `core/src/session/message-updater.ts`, `cli/src/run/noninteractive.ts` +25 |
| `session.unarchived` | durable | `core/src/session/session.ts` | `core/src/session/message-updater.ts`, `app/src/shell/navigation/playground-kit.tsx` +7 |
| `session.usage.recorded` | durable | `core/src/session/generate.ts`, `core/src/session/title.ts` +1 | `core/src/harness/snapshot.ts`, `core/src/session/message-updater.ts` +3 |
| `session.usage.updated` | ephemeral | `core/src/session/projector.ts` | `client/src/solid/data.ts`, `client/src/effect/api/api.ts` |
| `session.viewed` | durable | `core/src/session/session.ts` | `core/src/push/watcher.ts`, `core/src/session/message-updater.ts` +5 |
| `tui.command.execute` | ephemeral | ? | `tui/src/app.tsx`, `client/src/effect/api/api.ts` |
| `tui.prompt.append` | ephemeral | ? | `tui/src/component/prompt/index.tsx`, `client/src/effect/api/api.ts` |
| `tui.session.select` | ephemeral | ? | `tui/src/app.tsx`, `client/src/effect/api/api.ts` |
| `tui.toast.show` | ephemeral | ? | `tui/src/app.tsx`, `client/src/effect/api/api.ts` |
| `vcs.branch.updated` | ephemeral | `core/src/vcs.ts` | `client/src/solid/data.ts`, `client/src/effect/api/api.ts` |
| `workspace.failed` | ephemeral | ? | `core/src/orchestration/run.ts`, `core/src/tool/plugin/shell.ts` +3 |
| `workspace.ready` | ephemeral | ? | ? |
| `workspace.status` | ephemeral | ? | `core/src/orchestration/laptop/plugin.ts`, `core/src/session/sql.ts` +1 |
| `worktree.failed` | ephemeral | ? | `app/src/new-session/machine.ts`, `app/src/new-session/composer-adapter.ts` +2 |
| `worktree.ready` | ephemeral | ? | ? |

## Flags (74)

| Flag | Default | Read by |
| --- | --- | --- |
| `todo` | opt in | `core/src/policy/device-rules.ts`, `core/src/tool/plugin/todo.ts`, `app/src/session/composer/todo-pill.tsx` +64 |
| `media_blob` | on in local builds | `core/src/session/blob.ts`, `core/src/session/context.ts` |
| `artifacts` | on in local builds | `schema/src/control.ts`, `protocol/src/groups/artifact.ts`, `protocol/src/groups/orchestration.ts` +15 |
| `console_watches` | on in local builds | `core/src/plugin/provider/opencode.ts` |
| `model_promotions` | on in local builds | `core/src/plugin/models-dev.ts` |
| `model_speeds` | opt in | `core/src/plugin/models-dev.ts`, `core/src/plugin/provider/openai-subscription-models.ts` |
| `full_codemode` | on in local builds | `core/src/tool.ts`, `core/src/tool/plugin/cancel.ts`, `core/src/tool/plugin/codemode-agents.ts` +24 |
| `codemode_repl` | on in local builds | `core/src/session/context.ts`, `core/src/codemode/job.ts` |
| `codemode_shell_timeout` | on in local builds | `core/src/tool/plugin/shell.ts` |
| `codemode_agents` | on in local builds | `core/src/tool/plugin/codemode-agents.ts`, `core/src/session/context.ts`, `core/src/session/runner/llm.ts` |
| `machines` | on in local builds | `core/src/file-access.ts`, `core/src/machine/instructions.ts`, `core/src/tool/plugin/cd.ts` +5 |
| `home_memory` | on in local builds | `core/src/plugin/home-memory.ts` |
| `project_overlay` | on in local builds | `core/src/config.ts` |
| `opencode_api` | on in local builds | `core/src/session/context.ts`, `core/src/plugin/skill.ts`, `core/src/codemode/api.ts` |
| `compaction_jobs` | on in local builds | `core/src/session/compaction.ts` |
| `session_tools` | on in local builds | `core/src/tool/plugin/cross-session.ts` |
| `sqlite_fts` | on in local builds | `core/src/tool/plugin/session-search.ts`, `core/src/tool/plugin/knowledge.ts`, `core/src/tool/plugin/learning.ts` +1 |
| `orchestration` | on in local builds | `schema/src/config/experimental.ts`, `protocol/src/client.ts`, `protocol/src/groups/orchestration.ts` +11 |
| `executive_kernel` | on in local builds | `core/src/orchestration/run.ts`, `core/src/tool/plugin/capability.ts`, `core/src/tool/plugin/blackboard.ts` +2 |
| `session_rollover` | opt in | `core/src/session/runner/llm.ts` |
| `effects_min` | on in local builds | `core/src/file-write.ts` |
| `edit_typecheck` | opt in | `core/src/tool/plugin/write.ts`, `core/src/tool/plugin/edit.ts` |
| `lsp_diagnostics` | on in local builds | `core/src/tool/plugin/write.ts`, `core/src/tool/plugin/edit.ts` |
| `mcp_pin` | opt in | `schema/src/config.ts`, `core/src/tool/mcp.ts`, `app/src/runtime/server/config-map.ts` |
| `skill_pin` | opt in | `schema/src/config.ts`, `core/src/tool/plugin/shell.ts`, `core/src/config/plugin/skill.ts` +1 |
| `admission` | opt in | `schema/src/config.ts`, `protocol/src/client.ts`, `protocol/src/groups/admission.ts` +8 |
| `fs_ops` | on in local builds | `core/src/tool/plugin/fs-ops.ts` |
| `mission_state` | opt in | `schema/src/config.ts`, `core/src/tool/plugin/clauses.ts`, `core/src/tool/plugin/todo.ts` +3 |
| `spool_v2` | on in local builds | `core/src/config/plugin/observers.ts` |
| `judge_v2` | on in local builds | `core/src/orchestration/evolution/plugin.ts` |
| `real_trial` | opt in | `core/src/orchestration/evolution/plugin.ts` |
| `orch_prompt_order` | on in local builds | `core/src/orchestration/run.ts` |
| `orch_escalation` | on in local builds | `core/src/orchestration/run.ts` |
| `adaptive_recovery` | on in local builds | `core/src/orchestration/run.ts` |
| `recovery_intelligence` | on in local builds | `core/src/orchestration/plugin.ts`, `core/src/orchestration/run.ts` |
| `execution_lifecycle` | on in local builds | `core/src/orchestration/plugin.ts`, `core/src/orchestration/run.ts` |
| `knowledge_index` | on in local builds | `core/src/tool/plugin/context.ts`, `core/src/tool/plugin/knowledge.ts`, `core/src/tool/plugin/learning.ts` +1 |
| `context_files` | on in local builds | `core/src/orchestration/api.ts`, `core/src/tool/plugin/context.ts`, `core/src/plugin/context-intelligence.ts` +1 |
| `advisory_learning` | on in local builds | `core/src/tool/plugin/learning.ts`, `core/src/plugin/context-intelligence.ts`, `core/src/plugin/goal.ts` +2 |
| `budget` | opt in | `schema/src/harness-event.ts`, `schema/src/orchestration.ts`, `schema/src/config/experimental.ts` +91 |
| `change_record` | opt in | `core/src/change/sql.ts`, `core/src/tool/plugin/undo-change.ts`, `core/src/plugin/change-record.ts` |
| `safe_undo` | opt in | `core/src/orchestration/run.ts` |
| `shell_sandbox` | opt in | `core/src/orchestration/plugin.ts` |
| `injection_firewall` | opt in | `core/src/tool/mcp.ts`, `core/src/plugin/injection-firewall.ts` |
| `risk_isolation` | opt in | `core/src/orchestration/plugin.ts`, `core/src/orchestration/run.ts` |
| `skill_runtime` | opt in | `core/src/tool/plugin/skill.ts` |
| `device_rules` | opt in | `core/src/plugin/device-rules.ts`, `core/src/mcp/presets.ts` |
| `auto_verify` | on in local builds | `core/src/plugin/goal.ts` |
| `request_reader` | on in local builds | `core/src/plugin/request-reader.ts` |
| `orch_router_pick` | on in local builds | `core/src/orchestration/run.ts` |
| `skill_isolation` | on in local builds | `core/src/orchestration/run.ts`, `core/src/orchestration/skill-isolation-plugin.ts` |
| `skill_update` | on in local builds | `core/src/config/plugin/skill.ts` |
| `direct_edits` | on in local builds | `core/src/orchestration/plugin.ts` |
| `page_check` | on in local builds | `core/src/plugin/page-check.ts` |
| `laptop` | opt in | `schema/src/harness-event.ts`, `schema/src/config/experimental.ts`, `core/src/memory/store.ts` +14 |
| `capability_blocks` | on in local builds | `core/src/permission.ts`, `core/src/session/runner/step.ts` |
| `capability_cards` | on in local builds | **none** |
| `preview` | on in local builds | `protocol/src/groups/versions.ts`, `core/src/permission.ts`, `core/src/artifact/format.ts` +196 |
| `review` | on in local builds | `schema/src/evolution.ts`, `schema/src/config/experimental.ts`, `core/src/evolution/mission.ts` +186 |
| `quote_check` | on in local builds | `core/src/orchestration/prompt.ts`, `core/src/tool/plugin/quote-check.ts` |
| `keel_tools` | on in local builds | `core/src/orchestration/keel-plugin.ts` |
| `keel_doc_checks` | on in local builds | `core/src/orchestration/run.ts` |
| `output_verifiers` | on in local builds | `core/src/orchestration/run.ts` |
| `harness_probe` | opt in | **none** |
| `litellm` | on in local builds | `core/src/plugin/provider/litellm.ts` |
| `portkey` | on in local builds | `core/src/plugin/provider/portkey.ts` |
| `kong` | on in local builds | `core/src/plugin/provider/kong.ts` |
| `browser_stream_tunnel` | on in local builds | `core/src/plugin/internal.ts` |
| `identities` | on in local builds | `core/src/identity.ts`, `core/src/plugin/provider/kong.ts`, `core/src/plugin/provider/litellm.ts` +6 |
| `rich_media` | on in local builds | **none** |
| `mcp_apps` | on in local builds | `core/src/tool/mcp.ts`, `core/src/mcp/index.ts`, `app/src/settings/experimental/mcp-apps.ts` +1 |
| `sidebar_multi_select` | on in local builds | `app/src/shell/titlebar/sidebar-selection.tsx` |
| `workspace_intel` | on in local builds | `core/src/integration/project-intelligence.ts`, `server/src/handlers/intelligence.ts` |
| `env_secrets` | opt in | `core/src/shell.ts`, `core/src/env-secret/instructions.ts`, `core/src/tool/plugin/env-secret.ts` +2 |

## Model tools found by registration text (113)

| Tool | Registered in | In the binary |
| --- | --- | --- |
| `artifact_create` | `core/src/tool/plugin/artifact.ts` | yes |
| `artifact_delete` | `core/src/tool/plugin/artifact.ts` | yes |
| `artifact_generate` | `core/src/tool/plugin/blackboard.ts` | yes |
| `artifact_inspect` | `core/src/tool/plugin/blackboard.ts` | yes |
| `artifact_list` | `core/src/tool/plugin/blackboard.ts` | yes |
| `artifact_load` | `core/src/tool/plugin/blackboard.ts` | yes |
| `artifact_read` | `core/src/tool/plugin/artifact.ts` | yes |
| `artifact_register` | `core/src/tool/plugin/blackboard.ts` | yes |
| `artifact_update` | `core/src/tool/plugin/artifact.ts` | yes |
| `automation` | `core/src/tool/plugin/automation.ts` | yes |
| `batch` | `core/src/orchestration/laptop/plugin.ts` | yes |
| `blackboard_read` | `core/src/tool/plugin/blackboard.ts` | yes |
| `blackboard_write` | `core/src/tool/plugin/blackboard.ts` | yes |
| `browser` | `core/src/orchestration/laptop/plugin.ts` | yes |
| `browser` | `plugin-browser/src/tools.ts` | yes |
| `bun` | `core/src/codemode/bun.ts` | yes |
| `capability_inspect` | `core/src/tool/plugin/capability.ts` | yes |
| `capability_provision` | `core/src/tool/plugin/capability.ts` | yes |
| `capability_search` | `core/src/tool/plugin/capability.ts` | yes |
| `card` | `core/src/orchestration/laptop/plugin.ts` | yes |
| `cd` | `core/src/tool/plugin/cd.ts` | yes |
| `check` | `core/src/orchestration/keel-plugin.ts` | yes |
| `command` | `core/src/command.ts` | yes |
| `context_fetch` | `core/src/tool/plugin/blackboard.ts` | yes |
| `copy` | `core/src/tool/plugin/machine.ts` | yes |
| `create` | `core/src/tool/plugin/automation.ts` | yes |
| `create` | `core/src/tool/plugin/cross-session.ts` | yes |
| `dbus` | `core/src/orchestration/laptop/plugin.ts` | yes |
| `delegate` | `core/src/orchestration/plugin.ts` | yes |
| `delete` | `core/src/tool/plugin/automation.ts` | yes |
| `demo` | `core/src/orchestration/laptop/plugin.ts` | yes |
| `desktop` | `core/src/orchestration/laptop/plugin.ts` | yes |
| `discover` | `core/src/tool/plugin/learning.ts` | yes |
| `doctor` | `core/src/orchestration/laptop/plugin.ts` | yes |
| `done` | `core/src/orchestration/plugin.ts` | yes |
| `edit` | `core/src/automation/code.ts` | yes |
| `escalate` | `core/src/orchestration/plugin.ts` | yes |
| `events` | `core/src/plugin/provider/opencode-watches.ts` | yes |
| `evolve` | `core/src/orchestration/evolution/plugin.ts` | yes |
| `execute` | `core/src/codemode/tool.ts` | yes |
| `external_directory` | `core/src/automation/code.ts` | yes |
| `fanout` | `core/src/orchestration/plugin.ts` | yes |
| `find` | `core/src/orchestration/keel-plugin.ts` | yes |
| `find` | `core/src/orchestration/laptop/plugin.ts` | yes |
| `forward` | `core/src/tool/plugin/machine.ts` | yes |
| `gateway` | `core/src/orchestration/laptop/plugin.ts` | yes |
| `goal` | `core/src/plugin/goal.ts` | yes |
| `handoff` | `core/src/orchestration/laptop/plugin.ts` | yes |
| `history` | `core/src/orchestration/plugin.ts` | yes |
| `input` | `core/src/orchestration/laptop/plugin.ts` | yes |
| `inspect` | `core/src/tool/plugin/context.ts` | yes |
| `interrupt` | `core/src/tool/plugin/session-interrupt.ts` | yes |
| `keel` | `core/src/orchestration/keel-plugin.ts` | yes |
| `laptop_workspace_input` | `core/src/orchestration/laptop/mcp.ts` | **no** |
| `laptop_workspace_observe` | `core/src/orchestration/laptop/mcp.ts` | **no** |
| `laptop_workspace_start` | `core/src/orchestration/laptop/mcp.ts` | **no** |
| `laptop_workspace_status` | `core/src/orchestration/laptop/mcp.ts` | **no** |
| `laptop_workspace_stop` | `core/src/orchestration/laptop/mcp.ts` | **no** |
| `list` | `core/src/tool/plugin/automation.ts` | yes |
| `list` | `core/src/tool/plugin/machine.ts` | yes |
| `list_mcp_events` | `core/src/tool/plugin/mcp-events.ts` | yes |
| `list_mcp_resources` | `core/src/tool/plugin/mcp-resource.ts` | yes |
| `macro` | `core/src/orchestration/laptop/plugin.ts` | yes |
| `main` | `core/src/plugin/vcs/git.ts` | yes |
| `master` | `core/src/plugin/vcs/git.ts` | yes |
| `memory` | `core/src/orchestration/laptop/plugin.ts` | yes |
| `models` | `core/src/tool/plugin/opencode.ts` | yes |
| `move` | `core/src/tool/plugin/machine.ts` | yes |
| `move` | `core/src/tool/plugin/opencode.ts` | yes |
| `name` | `core/src/orchestration/laptop/plugin.ts` | yes |
| `note` | `core/src/tool/plugin/learning.ts` | yes |
| `open` | `core/src/orchestration/laptop/plugin.ts` | yes |
| `opencode` | `core/src/tool/plugin/opencode.ts` | yes |
| `opencode` | `core/src/plugin/websearch/tinyfish.ts` | yes |
| `opencode` | `core/src/plugin/provider/claude-agent/tools/server.ts` | yes |
| `pause` | `core/src/tool/plugin/automation.ts` | yes |
| `pin` | `core/src/tool/plugin/context.ts` | yes |
| `plan` | `core/src/orchestration/laptop/plugin.ts` | yes |
| `procedure` | `core/src/tool/plugin/learning.ts` | yes |
| `prompt` | `core/src/tool/plugin/cross-session.ts` | yes |
| `read` | `core/src/tool/plugin/session-search.ts` | yes |
| `read` | `core/src/tool/plugin/context.ts` | yes |
| `read` | `core/src/tool/plugin/knowledge.ts` | yes |
| `read` | `core/src/automation/code.ts` | yes |
| `read_mcp_resource` | `core/src/tool/plugin/mcp-resource.ts` | yes |
| `recall` | `core/src/orchestration/laptop/plugin.ts` | yes |
| `recall` | `core/src/tool/plugin/learning.ts` | yes |
| `rename` | `core/src/tool/plugin/opencode.ts` | yes |
| `request` | `core/src/orchestration/plugin.ts` | yes |
| `resume` | `core/src/tool/plugin/automation.ts` | yes |
| `run` | `core/src/orchestration/plugin.ts` | yes |
| `screen` | `core/src/orchestration/laptop/plugin.ts` | yes |
| `search` | `core/src/tool/plugin/session-search.ts` | yes |
| `search` | `core/src/tool/plugin/context.ts` | yes |
| `search` | `core/src/tool/plugin/knowledge.ts` | yes |
| `status` | `core/src/tool/plugin/knowledge.ts` | yes |
| `system` | `core/src/orchestration/laptop/plugin.ts` | yes |
| `trigger` | `core/src/orchestration/laptop/plugin.ts` | yes |
| `unforward` | `core/src/tool/plugin/machine.ts` | yes |
| `unwatch` | `core/src/plugin/provider/opencode-watches.ts` | yes |
| `update` | `core/src/tool/plugin/automation.ts` | yes |
| `use` | `core/src/orchestration/keel-plugin.ts` | yes |
| `verdict` | `core/src/orchestration/plugin.ts` | yes |
| `verify` | `core/src/orchestration/laptop/plugin.ts` | yes |
| `virtual` | `core/src/orchestration/laptop/plugin.ts` | yes |
| `voice` | `core/src/orchestration/laptop/plugin.ts` | yes |
| `watch` | `core/src/plugin/provider/opencode-watches.ts` | yes |
| `watches` | `core/src/plugin/provider/opencode-watches.ts` | yes |
| `webfetch` | `core/src/automation/code.ts` | yes |
| `work_order` | `core/src/orchestration/plugin.ts` | yes |
| `worktree_create` | `core/src/tool/plugin/opencode.ts` | yes |
| `worktree_list` | `core/src/tool/plugin/opencode.ts` | yes |
| `worktree_remove` | `core/src/tool/plugin/opencode.ts` | yes |

## Terminal slash commands (111)

| Command | Aliases | Defined in | In the binary |
| --- | --- | --- | --- |
| /add-model | endpoints | `tui/src/feature-plugins/system/add-model.tsx` | yes |
| /admit |  | `tui/src/feature-plugins/system/admission.tsx` | yes |
| /agents |  | `tui/src/app.tsx` | yes |
| /apps | connect-app | `tui/src/feature-plugins/system/connect.tsx` | yes |
| /artifacts |  | `tui/src/feature-plugins/system/artifacts.tsx` | yes |
| /auto-model |  | `tui/src/feature-plugins/system/task-models.tsx` | yes |
| /backup |  | `tui/src/feature-plugins/system/system-center.tsx` | yes |
| /blackboard |  | `tui/src/feature-plugins/system/blackboard.tsx` | yes |
| /blocks |  | `tui/src/feature-plugins/system/blocks.tsx` | yes |
| /board |  | `tui/src/feature-plugins/system/board.tsx` | yes |
| /bot |  | `tui/src/feature-plugins/system/companion.tsx` | yes |
| /btw |  | `tui/src/feature-plugins/prompt/btw.tsx` | yes |
| /cd |  | `tui/src/component/prompt/index.tsx` | yes |
| /center |  | `tui/src/feature-plugins/system/center.tsx` | yes |
| /changes |  | `tui/src/feature-plugins/system/change-drawer.tsx` | yes |
| /clear |  | `tui/src/app.tsx` | yes |
| /compact |  | `tui/src/routes/session/index.tsx` | yes |
| /companion |  | `tui/src/feature-plugins/system/companion.tsx` | yes |
| /config-raw |  | `tui/src/app.tsx` | yes |
| /connect | login, auth | `tui/src/app.tsx` | yes |
| /connections |  | `tui/src/feature-plugins/system/center.tsx` | yes |
| /context |  | `tui/src/feature-plugins/system/context.tsx` | yes |
| /copy |  | `tui/src/routes/session/index.tsx` | yes |
| /debug |  | `tui/src/app.tsx` | yes |
| /default-model |  | `tui/src/feature-plugins/system/task-models.tsx` | yes |
| /diff |  | `tui/src/feature-plugins/system/diff-viewer.tsx` | yes |
| /doctor |  | `tui/src/feature-plugins/system/doctor.tsx` | yes |
| /editor |  | `tui/src/component/prompt/index.tsx` | yes |
| /ethereal |  | `tui/src/feature-plugins/system/companion.tsx` | yes |
| /evolution |  | `tui/src/feature-plugins/system/companion.tsx` | yes |
| /evolve |  | `tui/src/feature-plugins/system/evolution.tsx` | yes |
| /exec-mode |  | `tui/src/feature-plugins/system/center.tsx` | yes |
| /exit | quit, q | `tui/src/app.tsx` | yes |
| /explore |  | `tui/src/feature-plugins/system/context-explorer.tsx` | yes |
| /export |  | `tui/src/routes/session/index.tsx` | yes |
| /export |  | `tui/src/feature-plugins/system/system-center.tsx` | yes |
| /find |  | `tui/src/feature-plugins/system/find.tsx` | yes |
| /floor |  | `tui/src/feature-plugins/system/floor.tsx` | yes |
| /focus |  | `tui/src/component/session-frame.tsx` | yes |
| /forget |  | `tui/src/feature-plugins/system/system-center.tsx` | yes |
| /fork |  | `tui/src/routes/session/index.tsx` | yes |
| /github |  | `tui/src/feature-plugins/system/center.tsx` | yes |
| /harness | menu | `tui/src/feature-plugins/system/harness-menu.tsx` | yes |
| /help |  | `tui/src/app.tsx` | yes |
| /highlights |  | `tui/src/app.tsx` | yes |
| /how |  | `tui/src/feature-plugins/system/how.tsx` | yes |
| /import |  | `tui/src/feature-plugins/system/system-center.tsx` | yes |
| /intelligence |  | `tui/src/feature-plugins/system/intelligence.tsx` | yes |
| /keys |  | `tui/src/feature-plugins/system/keys.tsx` | yes |
| /knowledge |  | `tui/src/feature-plugins/system/intelligence.tsx` | yes |
| /lab |  | `tui/src/feature-plugins/system/companion.tsx` | yes |
| /learn |  | `tui/src/feature-plugins/system/learning.tsx` | yes |
| /learning |  | `tui/src/feature-plugins/system/learning.tsx` | yes |
| /mcps |  | `tui/src/app.tsx` | yes |
| /memory |  | `tui/src/feature-plugins/system/memory.tsx` | yes |
| /mode |  | `tui/src/app.tsx` | yes |
| /models |  | `tui/src/app.tsx` | yes |
| /needs |  | `tui/src/feature-plugins/home/overview.tsx` | yes |
| /new |  | `tui/src/app.tsx` | yes |
| /nexus |  | `tui/src/feature-plugins/system/nexus.tsx` | yes |
| /offline |  | `tui/src/feature-plugins/system/system-center.tsx` | yes |
| /omniroute | gateway, providers, accounts | `tui/src/feature-plugins/system/center.tsx` | yes |
| /open | projects, project | `tui/src/app.tsx` | yes |
| /packs |  | `tui/src/feature-plugins/system/pack-picker.tsx` | yes |
| /pair |  | `tui/src/app.tsx` | yes |
| /patterns |  | `tui/src/feature-plugins/system/intelligence.tsx` | yes |
| /perf |  | `tui/src/feature-plugins/system/perf.tsx` | yes |
| /plugins |  | `tui/src/feature-plugins/system/plugins.tsx` | yes |
| /pool |  | `tui/src/feature-plugins/system/skill-pool.tsx` | yes |
| /project-plugins |  | `tui/src/feature-plugins/system/project-plugins.tsx` | yes |
| /recipe |  | `tui/src/feature-plugins/system/recipe.tsx` | yes |
| /recovery |  | `tui/src/feature-plugins/system/recovery.tsx` | yes |
| /redo |  | `tui/src/routes/session/index.tsx` | yes |
| /reload |  | `tui/src/app.tsx` | yes |
| /rename |  | `tui/src/routes/session/index.tsx` | yes |
| /replay |  | `tui/src/feature-plugins/system/run-replay.tsx` | yes |
| /report |  | `tui/src/feature-plugins/system/run-report.tsx` | yes |
| /research |  | `tui/src/feature-plugins/system/intelligence.tsx` | yes |
| /restart |  | `tui/src/app.tsx` | yes |
| /restore |  | `tui/src/feature-plugins/system/system-center.tsx` | yes |
| /runtime |  | `tui/src/feature-plugins/system/runtime.tsx` | yes |
| /safety |  | `tui/src/feature-plugins/system/safety-switches.tsx` | yes |
| /search |  | `tui/src/routes/session/index.tsx` | yes |
| /search |  | `tui/src/feature-plugins/system/find.tsx` | yes |
| /security |  | `tui/src/feature-plugins/system/system-center.tsx` | yes |
| /sessions | resume, continue | `tui/src/app.tsx` | yes |
| /settings |  | `tui/src/feature-plugins/system/settings.tsx` | yes |
| /setup |  | `tui/src/feature-plugins/system/setup-wizard.tsx` | yes |
| /skill |  | `tui/src/feature-plugins/system/skill-pool.tsx` | yes |
| /skills |  | `tui/src/component/prompt/index.tsx` | yes |
| /stats |  | `tui/src/feature-plugins/system/stats.tsx` | yes |
| /status |  | `tui/src/app.tsx` | yes |
| /steer |  | `tui/src/feature-plugins/system/steer-bar.tsx` | yes |
| /stop-all |  | `tui/src/feature-plugins/system/system-center.tsx` | yes |
| /study |  | `tui/src/feature-plugins/system/study-mode.tsx` | yes |
| /system |  | `tui/src/feature-plugins/system/system-center.tsx` | yes |
| /task-models | routing | `tui/src/feature-plugins/system/task-models.tsx` | yes |
| /terminal |  | `tui/src/component/session-frame.tsx` | yes |
| /themes |  | `tui/src/app.tsx` | yes |
| /timeline |  | `tui/src/routes/session/index.tsx` | yes |
| /ultimate |  | `tui/src/feature-plugins/system/ultimate.tsx` | yes |
| /undo |  | `tui/src/routes/session/index.tsx` | yes |
| /update |  | `tui/src/app.tsx` | yes |
| /usage | cost | `tui/src/app.tsx` | yes |
| /variants | thinking, effort | `tui/src/app.tsx` | yes |
| /versions |  | `tui/src/feature-plugins/system/versions.tsx` | yes |
| /view |  | `tui/src/feature-plugins/system/view.tsx` | yes |
| /voice | mic | `tui/src/component/prompt/index.tsx` | yes |
| /web |  | `tui/src/feature-plugins/system/center.tsx` | yes |
| /why |  | `tui/src/feature-plugins/system/why.tsx` | yes |
| /worktrees |  | `tui/src/component/prompt/index.tsx` | yes |
