# Key bindings

The defaults below come from the key map in [`packages/tui/src/config/keybind.ts`](../../packages/tui/src/config/keybind.ts).
The leader key is `ctrl+x`: `ctrl+x m` means press `ctrl+x`, release, then press `m`. A comma separates alternatives.

`/keys` shows the map inside the program. To change a binding, set `keybinds` in `~/.config/opencode/cli.json` (the screen settings, which `/settings` edits), using the
name in the first column, for example `"session.new": "ctrl+n"`.

## App

| Name | Keys | Does |
| --- | --- | --- |
| `leader` | `ctrl+x` | Leader key for keybind combinations |
| `app.exit` | `ctrl+c`, `ctrl+d`, `ctrl+x q` | Exit the application |
| `app.clear` | `ctrl+l` | Clear the screen in mini |
| `app.debug` | unbound | Toggle debug panel |
| `app.console` | unbound | Toggle console |
| `app.scrap` | unbound | Open scrap screen |
| `app.toggle.animations` | unbound | Toggle animations |
| `app.toggle.file_context` | unbound | Toggle file context |
| `app.toggle.diffwrap` | unbound | Toggle diff wrapping |
| `app.toggle.paste_summary` | unbound | Toggle paste summary |

## Sessions and tabs

| Name | Keys | Does |
| --- | --- | --- |
| `session.sidebar.toggle` | `ctrl+x b` | Toggle sidebar |
| `session.toggle.scrollbar` | unbound | Toggle session scrollbar |
| `session.export` | `ctrl+x x` | Export session to editor |
| `session.copy` | unbound | Copy session transcript |
| `session.copy.id` | unbound | Copy session ID |
| `session.move` | unbound | Manage workspaces |
| `session.new` | `ctrl+x n` | Create a new session |
| `session.list` | `ctrl+x l` | List all sessions |
| `session.tab.next` | `ctrl+tab`, `alt+down` | Switch to next open session tab |
| `session.tab.previous` | `ctrl+shift+tab`, `alt+up` | Switch to previous open session tab |
| `session.tab.history.back` | unbound | Go back in session tab history |
| `session.tab.history.forward` | `ctrl+i` | Go forward in session tab history |
| `session.tab.next_unread` | `alt+shift+down` | Switch to next unread session tab |
| `session.tab.previous_unread` | `alt+shift+up` | Switch to previous unread session tab |
| `session.tab.close` | `ctrl+x w` | Close current session tab |
| `session.tab.reopen` | `ctrl+shift+t` | Reopen last closed session tab |
| `session.timeline` | `ctrl+x g` | Show session timeline |
| `session.find` | `ctrl+x f`, `super+f` | Find in session |
| `session.media.view` | `ctrl+x i` | View session media |
| `session.fork` | unbound | Fork session from message |
| `session.rename` | `ctrl+r` | Rename session |
| `session.delete` | `ctrl+d` | Delete session |
| `session.share` | unbound | Deprecated: session sharing was removed |
| `session.unshare` | unbound | Deprecated: session sharing was removed |
| `session.interrupt` | `escape` | Interrupt current session |
| `session.background` | `ctrl+b` | Background blocking session tools |
| `session.compact` | `ctrl+x c` | Compact the session |
| `session.aside` | unbound | Ask a side question |
| `session.cd` | unbound | Change working directory |
| `session.queued_prompts` | `ctrl+x q` | Manage queued prompts |
| `session.toggle.exploration_grouping` | unbound | Toggle related tool call grouping |
| `session.verbosity.cycle` | unbound | Cycle transcript verbosity |
| `session.child.first` | `down` | Toggle subagent picker |
| `session.child.next` | `right` | Go to next child session |
| `session.child.previous` | `left` | Go to previous child session |
| `session.parent` | `up` | Go to parent session |
| `session.pin.toggle` | `ctrl+f` | Pin or unpin session in the session list |
| `session.quick_switch.1` | `ctrl+x 1` | Switch to session in quick slot 1 |
| `session.quick_switch.2` | `ctrl+x 2` | Switch to session in quick slot 2 |
| `session.quick_switch.3` | `ctrl+x 3` | Switch to session in quick slot 3 |
| `session.quick_switch.4` | `ctrl+x 4` | Switch to session in quick slot 4 |
| `session.quick_switch.5` | `ctrl+x 5` | Switch to session in quick slot 5 |
| `session.quick_switch.6` | `ctrl+x 6` | Switch to session in quick slot 6 |
| `session.quick_switch.7` | `ctrl+x 7` | Switch to session in quick slot 7 |
| `session.quick_switch.8` | `ctrl+x 8` | Switch to session in quick slot 8 |
| `session.quick_switch.9` | `ctrl+x 9` | Switch to session in quick slot 9 |
| `session.tab.select.1` | `ctrl+x 1`, `ctrl+1` | Switch to session tab 1 |
| `session.tab.select.2` | `ctrl+x 2`, `ctrl+2` | Switch to session tab 2 |
| `session.tab.select.3` | `ctrl+x 3`, `ctrl+3` | Switch to session tab 3 |
| `session.tab.select.4` | `ctrl+x 4`, `ctrl+4` | Switch to session tab 4 |
| `session.tab.select.5` | `ctrl+x 5`, `ctrl+5` | Switch to session tab 5 |
| `session.tab.select.6` | `ctrl+x 6`, `ctrl+6` | Switch to session tab 6 |
| `session.tab.select.7` | `ctrl+x 7`, `ctrl+7` | Switch to session tab 7 |
| `session.tab.select.8` | `ctrl+x 8`, `ctrl+8` | Switch to session tab 8 |
| `session.tab.select.9` | `ctrl+x 9`, `ctrl+9` | Switch to session tab 9 |
| `session.tab.select.10` | `ctrl+x 0`, `ctrl+0` | Switch to session tab 10 |
| `session.page.up` | `pageup`, `ctrl+alt+b`, `kppageup` | Scroll messages up by one page |
| `session.page.down` | `pagedown`, `ctrl+alt+f`, `kppagedown` | Scroll messages down by one page |
| `session.line.up` | `ctrl+alt+y` | Scroll messages up by one line |
| `session.line.down` | `ctrl+alt+e` | Scroll messages down by one line |
| `session.half.page.up` | `ctrl+alt+u` | Scroll messages up by half page |
| `session.half.page.down` | `ctrl+alt+d` | Scroll messages down by half page |
| `session.first` | `ctrl+g`, `home`, `alt+home`, `kphome` | Navigate to first message |
| `session.last` | `ctrl+alt+g`, `end`, `kpend` | Navigate to last message |
| `session.message.next` | unbound | Navigate to next message |
| `session.message.previous` | unbound | Navigate to previous message |
| `session.message.user.next` | `super+alt+]` | Navigate to next user message |
| `session.message.user.previous` | `super+alt+[` | Navigate to previous user message |
| `session.messages_last_user` | `alt+end` | Navigate to last user message |
| `session.undo` | `ctrl+x u` | Undo message |
| `session.redo` | `ctrl+x r` | Redo message |
| `session.toggle.thinking` | unbound | Toggle thinking blocks visibility |

## Prompt

| Name | Keys | Does |
| --- | --- | --- |
| `prompt.editor` | `ctrl+x e` | Open external editor |
| `prompt.voice` | unbound | Speak a prompt: start or stop the microphone |
| `prompt.submit` | unbound | Submit prompt |
| `prompt.queue` | `ctrl+x return` | Queue prompt |
| `prompt.editor_context.clear` | unbound | Clear editor context |
| `prompt.images.view` | `ctrl+x i` | View image attachments |
| `prompt.skills` | unbound | Open skill selector |
| `prompt.stash` | unbound | Stash prompt |
| `prompt.stash.pop` | unbound | Pop stashed prompt |
| `prompt.stash.list` | unbound | List stashed prompts |
| `prompt.clear` | `ctrl+c` | Clear input field |
| `prompt.paste` | `ctrl+v` | Paste from clipboard |
| `prompt.history.previous` | `up` | Previous history item |
| `prompt.history.next` | `down` | Next history item |
| `prompt.autocomplete.prev` | `up`, `ctrl+p` | Move to previous autocomplete item |
| `prompt.autocomplete.next` | `down`, `ctrl+n` | Move to next autocomplete item |
| `prompt.autocomplete.hide` | `escape` | Hide autocomplete |
| `prompt.autocomplete.select` | `return` | Select autocomplete item |
| `prompt.autocomplete.complete` | `tab` | Complete autocomplete item |

## Text input

| Name | Keys | Does |
| --- | --- | --- |
| `input.submit` | `return` | Submit input |
| `input.newline` | `shift+return`, `ctrl+return`, `alt+return`, `ctrl+j` | Insert newline in input |
| `input.move.left` | `left`, `ctrl+b` | Move cursor left in input |
| `input.move.right` | `right`, `ctrl+f` | Move cursor right in input |
| `input.move.up` | `up` | Move cursor up in input |
| `input.move.down` | `down` | Move cursor down in input |
| `input.select.left` | `shift+left` | Select left in input |
| `input.select.right` | `shift+right` | Select right in input |
| `input.select.up` | `shift+up` | Select up in input |
| `input.select.down` | `shift+down` | Select down in input |
| `input.line.home` | `ctrl+a` | Move to start of line in input |
| `input.line.end` | `ctrl+e` | Move to end of line in input |
| `input.select.line.home` | `ctrl+shift+a` | Select to start of line in input |
| `input.select.line.end` | `ctrl+shift+e` | Select to end of line in input |
| `input.visual.line.home` | `alt+a` | Move to start of visual line in input |
| `input.visual.line.end` | `alt+e` | Move to end of visual line in input |
| `input.select.visual.line.home` | `alt+shift+a` | Select to start of visual line in input |
| `input.select.visual.line.end` | `alt+shift+e` | Select to end of visual line in input |
| `input.buffer.home` | unbound | Move to start of buffer in input |
| `input.buffer.end` | unbound | Move to end of buffer in input |
| `input.select.buffer.home` | `shift+home` | Select to start of buffer in input |
| `input.select.buffer.end` | `shift+end` | Select to end of buffer in input |
| `input.delete.line` | `ctrl+shift+d` | Delete line in input |
| `input.delete.to.line.end` | `ctrl+k` | Delete to end of line in input |
| `input.delete.to.line.start` | `ctrl+u` | Delete to start of line in input |
| `input.backspace` | `backspace`, `shift+backspace` | Backspace in input |
| `input.delete` | `ctrl+d`, `delete`, `shift+delete` | Delete character in input |
| `input.undo` | `ctrl+-`, `super+z` | Undo in input |
| `input.redo` | `ctrl+.`, `super+shift+z` | Redo in input |
| `input.word.forward` | `alt+f`, `alt+right`, `ctrl+right` | Move word forward in input |
| `input.word.backward` | `alt+b`, `alt+left`, `ctrl+left` | Move word backward in input |
| `input.select.word.forward` | `alt+shift+f`, `alt+shift+right` | Select word forward in input |
| `input.select.word.backward` | `alt+shift+b`, `alt+shift+left` | Select word backward in input |
| `input.delete.word.forward` | `alt+d`, `alt+delete`, `ctrl+delete` | Delete word forward in input |
| `input.delete.word.backward` | `ctrl+w`, `ctrl+backspace`, `alt+backspace` | Delete word backward in input |
| `input.select.all` | `super+a` | Select all in input |

## Composer

| Name | Keys | Does |
| --- | --- | --- |
| `composer.subagent.up` | `up` | Previous subagent |
| `composer.subagent.down` | `down` | Next subagent |
| `composer.subagent.select` | `return` | Navigate to subagent |
| `composer.subagent.interrupt` | `ctrl+d` | Interrupt subagent |
| `composer.shell.up` | `up` | Previous shell |
| `composer.shell.down` | `down` | Next shell |
| `composer.shell.select` | `return` | View shell output |
| `composer.shell.kill` | `ctrl+d` | Kill shell command |
| `composer.script.up` | `up` | Previous script |
| `composer.script.down` | `down` | Next script |
| `composer.script.cancel` | `ctrl+d` | Cancel script |
| `composer.terminal.up` | `up`, `k` | Previous terminal |
| `composer.terminal.down` | `down`, `j` | Next terminal |
| `composer.terminal.select` | `return` | Select terminal |

## Models

| Name | Keys | Does |
| --- | --- | --- |
| `model.dialog.provider` | `ctrl+a` | Open provider list from model dialog |
| `model.dialog.favorite` | `ctrl+f` | Toggle model favorite status |
| `model.dialog.usage` | unbound | Deprecated: usage moved to /usage |
| `model.list` | `ctrl+x m` | List available models |
| `model.cycle_recent` | `f2` | Next recently used model |
| `model.cycle_recent_reverse` | `shift+f2` | Previous recently used model |
| `model.cycle_favorite` | unbound | Next favorite model |
| `model.cycle_favorite_reverse` | unbound | Previous favorite model |
| `variant.cycle` | `ctrl+t` | Cycle model variants |
| `variant.list` | unbound | List model variants |

## Agents

| Name | Keys | Does |
| --- | --- | --- |
| `agent.list` | `ctrl+x a` | List agents |
| `agent.cycle` | `shift+tab` | Next agent |
| `agent.cycle.reverse` | unbound | Previous agent |

## Command

| Name | Keys | Does |
| --- | --- | --- |
| `command.palette.show` | `ctrl+p`, `ctrl+shift+p`, `super+k` | List available commands |

## Help

| Name | Keys | Does |
| --- | --- | --- |
| `help.show` | unbound | Open help dialog |

## Docs

| Name | Keys | Does |
| --- | --- | --- |
| `docs.open` | unbound | Open documentation |

## OpenCode

| Name | Keys | Does |
| --- | --- | --- |
| `opencode.settings` | unbound | Open settings |
| `opencode.status` | `ctrl+x s` | View status |
| `opencode.debug` | unbound | View debug info |

## Server

| Name | Keys | Does |
| --- | --- | --- |
| `server.pair` | unbound | Pair device |

## Service

| Name | Keys | Does |
| --- | --- | --- |
| `service.restart` | unbound | Restart service |

## Location

| Name | Keys | Does |
| --- | --- | --- |
| `location.reload` | unbound | Reload configuration |

## Diff viewer

| Name | Keys | Does |
| --- | --- | --- |
| `diff.open` | unbound | Open diff viewer |
| `diff.close` | `escape`, `q` | Close diff viewer |
| `diff.down` | `j`, `down` | Move diff viewer down |
| `diff.up` | `k`, `up` | Move diff viewer up |
| `diff.page.down` | `pagedown`, `ctrl+f` | Page diff viewer down |
| `diff.page.up` | `pageup`, `ctrl+b` | Page diff viewer up |
| `diff.half_page.down` | `ctrl+d` | Scroll diff viewer down half a page |
| `diff.half_page.up` | `ctrl+u` | Scroll diff viewer up half a page |
| `diff.first` | `gg`, `home` | Go to the start of the diff |
| `diff.last` | `shift+g`, `end` | Go to the end of the diff |
| `diff.toggle` | unbound | Deprecated: file tree is mouse-controlled |
| `diff.expand` | unbound | Deprecated: file tree is mouse-controlled |
| `diff.expand_all` | unbound | Deprecated: file tree is mouse-controlled |
| `diff.collapse` | unbound | Deprecated: file tree is mouse-controlled |
| `diff.switch_focus` | unbound | Deprecated: keyboard navigation always controls the diff |
| `diff.next_hunk` | `]` | Jump to next diff hunk |
| `diff.previous_hunk` | `[` | Jump to previous diff hunk |
| `diff.next_file` | `n`, `alt+down` | Jump to next diff file |
| `diff.previous_file` | `p`, `alt+up` | Jump to previous diff file |
| `diff.toggle_file_tree` | `b` | Toggle diff viewer file tree |
| `diff.single_patch` | `s` | Toggle single patch view |
| `diff.switch_source` | `d` | Switch diff viewer source |
| `diff.toggle_view` | `v` | Toggle diff viewer split or unified view |
| `diff.toggle_fullscreen` | `f` | Toggle diff viewer full screen |
| `diff.mark_reviewed` | `m` | Toggle selected diff file reviewed |
| `diff.help` | `?`, `shift+?`, `shift+/` | Show more diff viewer shortcuts |

## Themes

| Name | Keys | Does |
| --- | --- | --- |
| `theme.switch` | unbound | List available themes |
| `theme.switch_mode` | unbound | Switch between light and dark theme mode |
| `theme.mode.lock` | unbound | Lock or unlock theme mode |

## Pane

| Name | Keys | Does |
| --- | --- | --- |
| `pane.focus.left` | `ctrl+x left` | Focus session pane |
| `pane.focus.right` | `ctrl+x right` | Focus right pane |

## Terminal pane

| Name | Keys | Does |
| --- | --- | --- |
| `terminal.select` | `ctrl+x down` | Select terminal |
| `terminal.toggle` | `ctrl+x t` | Toggle terminal pane |
| `terminal.close` | `ctrl+x up` | Close terminal pane |
| `terminal.suspend` | `ctrl+z` | Suspend terminal |
| `terminal.title.toggle` | unbound | Toggle terminal title |

## Open

| Name | Keys | Does |
| --- | --- | --- |
| `open.menu` | `ctrl+o` | Open recent sessions and projects |

## Queued prompts

| Name | Keys | Does |
| --- | --- | --- |
| `queued_prompt.undo` | `ctrl+u` | Undo queued prompt |
| `queued_prompt.delete` | `ctrl+d` | Delete queued prompt |

## Stash

| Name | Keys | Does |
| --- | --- | --- |
| `stash.delete` | `ctrl+d` | Delete stash entry |

## Mcp

| Name | Keys | Does |
| --- | --- | --- |
| `mcp.list` | unbound | List MCP servers |

## Usage

| Name | Keys | Does |
| --- | --- | --- |
| `usage.show` | unbound | View usage limits |

## Provider

| Name | Keys | Does |
| --- | --- | --- |
| `provider.connect` | unbound | Connect integration |

## Messages

| Name | Keys | Does |
| --- | --- | --- |
| `messages.copy` | `ctrl+x y` | Copy message |

## Dialogs

| Name | Keys | Does |
| --- | --- | --- |
| `dialog.select.prev` | `up`, `ctrl+p` | Move to previous dialog item |
| `dialog.select.next` | `down`, `ctrl+n` | Move to next dialog item |
| `dialog.select.page_up` | `pageup` | Move up one page in dialog |
| `dialog.select.page_down` | `pagedown` | Move down one page in dialog |
| `dialog.select.home` | `home` | Move to first dialog item |
| `dialog.select.end` | `end` | Move to last dialog item |
| `dialog.select.submit` | `return` | Submit selected dialog item |
| `dialog.prompt.submit` | `return` | Submit dialog prompt |
| `dialog.integration.rename` | `ctrl+r` | Rename integration account |
| `dialog.integration.delete` | `ctrl+d` | Delete integration account |
| `dialog.integration.copy` | `tab` | Copy authorization link |
| `dialog.worktree.generate` | `tab` | Generate worktree name |
| `dialog.move_session.new` | `ctrl+a` | New worktree |
| `dialog.move_session.move` | `ctrl+m` | Move session to worktree |
| `dialog.move_session.delete` | `ctrl+d` | Delete worktree |
| `dialog.move_session.refresh` | `ctrl+r` | Refresh worktrees |
| `dialog.mcp.toggle` | `space` | Toggle MCP server |
| `dialog.plugins.error` | `space` | View plugin error |
| `dialog.plugins.update` | `ctrl+u` | Update plugin from plugin dialog |
| `dialog.plugins.check` | `ctrl+r` | Check for plugin updates from plugin dialog |

## Permission

| Name | Keys | Does |
| --- | --- | --- |
| `permission.prompt.fullscreen` | `ctrl+f` | Toggle permission prompt fullscreen |

## Plugins

| Name | Keys | Does |
| --- | --- | --- |
| `plugins.toggle` | `return` | Toggle plugin |
| `plugins.list` | unbound | Open plugin manager dialog |

## Media

| Name | Keys | Does |
| --- | --- | --- |
| `media.pip.toggle` | `ctrl+x p` | Play or pause the picture-in-picture video |
| `media.pip.expand` | `ctrl+x o` | Open the picture-in-picture video in the media viewer |
| `media.pip.close` | unbound | Close the picture-in-picture video |

## Companion

| Name | Keys | Does |
| --- | --- | --- |
| `companion.close` | `escape` | Close the companion page |

## Nexus view

| Name | Keys | Does |
| --- | --- | --- |
| `nexus.close` | `escape` | Close the Nexus page |
| `nexus.view` | `v` | Next Nexus view |
| `nexus.fit` | `f` | Fit the Nexus canvas to the screen |
| `nexus.zoom.in` | `+` | Zoom the Nexus canvas in |
| `nexus.zoom.out` | `-` | Zoom the Nexus canvas out |
| `nexus.replay.back` | `[` | Step the Nexus replay back one revision |
| `nexus.replay.forward` | `]` | Step the Nexus replay forward, to live at the end |

## Animation lab

| Name | Keys | Does |
| --- | --- | --- |
| `lab.close` | `escape` | Close the animation lab |
| `lab.next` | `right` | Next motion in the animation lab |
| `lab.previous` | `left` | Previous motion in the animation lab |
| `lab.skin` | `s` | Next bot in the animation lab |
| `lab.stage` | `l` | Next evolution stage in the animation lab |
