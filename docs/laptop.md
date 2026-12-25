# OpenCode Laptop Mode — Operator Runbook

Laptop Mode (also launched via `/ultimate`) runs a dedicated `laptop` agent inside an isolated desktop workspace while keeping your own screen, pointer, notifications, credentials, and repositories protected.

---

## 1. Prerequisites & Opt-In Flag

Laptop Mode is **opt-in only** (`experimental.laptop` / `OPENCODE_FLAGS=laptop`). When disabled, zero `laptop_*` tools are registered.

Enable via environment variable:
```bash
OPENCODE_FLAGS=laptop opencode
```
Or in your global config:
```json
{
  "experimental": {
    "laptop": {
      "budgets": {
        "max_duration": "2 hours",
        "max_steps": 100,
        "max_cost_usd": 5,
        "max_consecutive_failures": 5,
        "warn_ratio": 0.8
      },
      "quiet_hours": { "start": "22:00", "end": "07:00" },
      "allowlists": {
        "domains": ["docs.python.org", "developer.mozilla.org"],
        "apps": ["kdialog", "libreoffice"]
      }
    }
  }
}
```

### Run Doctor First (`J6`)
Before your first task (or after a system update), run the read-only environment check:
- In the TUI: `/ultimate` → **Run laptop doctor (read-only)**
- Via tool: `laptop_doctor` (`probeNested: true` to live-test nested KWin)

Doctor checks (and prints exact owner commands for anything missing, without modifying system files):
- KWin version & `--virtual` nested Wayland support
- Capture backends (`ScreenShot2`, `spectacle`, `grim`, `import`)
- Input drivers (`eis`, `uinput`, `portal`, `ydotool`, `dotool`, `wtype`, `xdotool`)
- AT-SPI 2.0 accessibility bindings (`python3-gobject`)
- Isolation & rollback tools (`bwrap`, `snapper`, `/dev/kvm`, `qemu`)
- User groups (`input`, `kvm`) and optional voice models (`whisper-cli`, `piper`)

---

## 2. Starting & Watching a Task (`/ultimate`, `H1`, `H2`, `A3`)

1. Open a session in the TUI and type **`/ultimate`**.
2. Choose your access profile and watch mode:
   - **`workspace` (default, recommended):** isolated folders only, default-deny domain/app allowlists, one-way clipboard bridge (`host -> workspace`).
   - **`home-ro`:** read-only home (secrets hidden), write only to the workspace.
   - **`full`:** read-write home (secrets still hidden); keeps the non-rememberable risk pause (`G5`) active. It takes no automatic snapshot yet: take one with `G3` before a risky task.
   - Set the ceiling in config with `experimental.laptop.profile` (default `workspace`). A task asking for a wider profile needs your approval each time and is refused when unattended (`G2`).
   - For live control of your real desktop with commands (D-Bus, `kdotool`, `wpctl`, `nmcli`, `xdg-open`, `wtype`) instead of screenshots, set `experimental.laptop.system_control: true`. With no nested workspace the agent's shell and launched apps then run as you, unsandboxed. The credential-path guard, permission prompts and the kill switch stay on; hold Ctrl+Alt+Esc to stop.
   - Every app and shell command the agent starts runs under bubblewrap with that profile's mounts; without `bwrap` installed they are refused (`G1`).
   - **Watch mode:**
     - **`hidden`** (`kwin_wayland --virtual`): completely invisible background desktop; never touches your pointer or windows.
     - **`windowed`** (`kwin_wayland --wayland-display`): opens the nested desktop as a normal window (ideally on its own KDE virtual desktop) so you can watch live.
3. The **Ultimate Control Panel (`H2`)** opens in the session panel showing:
   - **Control Banner:** `AGENT IN CONTROL`, `PAUSED`, `YOU ARE IN CONTROL`, or `STOPPED`
   - **Plan (`D1`):** structured steps with expected observable results
   - **Action Feed & Latest Frame (`C10`):** live tool trail and masked evidence frame count
   - **Budget (`F4`) & Health (`F8`):** steps, cost, elapsed time, heartbeat age, sleep inhibitor warning, queue, and waiting approvals

To preview the panel standalone in storybook mode:
```bash
OPENCODE_STORY=ultimate-panel bun run dev:live
```

---

## 3. Pausing, Taking Over, and Resuming (`H3`, `H4`)

- **Pause:** parks the agent and holds the workspace alive so you can inspect state.
- **Take Over:** hands the workspace to you and clears the "Agent in control" banner. Use this whenever a login, MFA, SSO, or CAPTCHA appears (the agent **never** types into password fields or bypasses CAPTCHAs).
- **Resume:** before taking any next action, the agent **re-reads the screen, AT-SPI tree, and world state** and diffs them against the pre-takeover snapshot so it adapts to anything you edited or clicked.

---

## 4. Approvals, Outbox, and Rollback (`H5`, `G10`, `G3`)

- **Risky actions (`G5`)** (`Send`, `Delete`, `Pay`, `Submit`, `sudo`, bulk delete, installs, account/security settings, network config) ALWAYS force a fresh human confirmation — never remembered, even after "always allow".
- **Pending approvals (`/blocks`)** expire automatically (`5 min` default). **An expired or unattended approval is always a denial.**
- **Outbox (`G10`):** files, uploads, or outbound messages leave the workspace only after you approve the release card showing the exact file list and evidence frame.
- **Snapshots & Rollback (`G3`):** every task takes a pre-task snapshot (`snapper` when the subvolume is configured, otherwise instant `btrfs` reflink copy + SHA-256 manifest). Rollback always computes and displays the diff first and **never overwrites files you edited yourself** without your explicit confirmation.

---

## 5. Reviewing Completed Work (`H7`, `F9`, `G12`)

At task end, inspect the generated task report (`~/.opencode-harness/reports/<taskID>.md`):
- Completed vs. incomplete plan steps
- Changed file diff & exact rollback command
- Masked before/after evidence frame paths
- Budget spent & uncertainties list

Audit logs live in `~/.opencode-harness/logs/audit.jsonl` (rotated by size, secrets redacted, SHA-256 hash-chained for tamper detection via `LaptopAudit.verifyChain`).

---

## 6. Emergency Stop & Recovery (`G11`, `F2`, `A4`, `F5`)

### Emergency Stop (works even if the agent is hung)
Any of the following immediately writes the kill sentinel (`~/.opencode-harness/KILL`), stops the supervisor/daemon, closes workspaces/browsers, releases sleep inhibitors & systemd scopes, and refuses every laptop tool:
1. **KDE shortcut:** press **`Meta+Alt+Esc`** (when the KWin panic listener is active)
2. **Hardware chord:** hold **`Ctrl+Alt+Esc`** (when user is in the `input` group)

The chord, the KDE shortcut listener and two timers live in a watchdog process outside the opencode server, armed by the agent's first laptop action, so they work while the server is hung. The watchdog also stops the task when the server's heartbeat is silent for 30 s during a task (dead-man timer) or the task runs past 110% of its `maxDuration` budget. Stopping ends every process the agent started: nested desktops, apps, shells, its Chrome and input helpers.
3. **CLI / manual sentinel:**
   ```bash
   touch "${OPENCODE_HARNESS_HOME:-$HOME/.opencode-harness}/KILL"
   ```
4. **Resume after emergency stop** (only after verifying why it stopped):
   ```bash
   rm -f "${OPENCODE_HARNESS_HOME:-$HOME/.opencode-harness}/KILL"
   ```

### Troubleshooting
- **Input seems stuck or not landing in nested desktop:** run `laptop_doctor` to check driver availability (`eis` for nested Wayland, `/dev/uinput` permissions for host seat). Never grab real keyboards exclusively (kernel SysRq bug 193841).
- **Orphaned workspace or stale Wayland socket after crash:** run `laptop_virtual` with `action: "reap"` (or `LaptopWorkspace.reapOrphans`) to terminate leftover compositors/private D-Bus helpers and remove stale sockets.
- **Sleep inhibitor left active (battery drain):** check `systemd-inhibit --list`; closing the task or engaging the kill switch releases `opencode-laptop` automatically.
- **Runaway memory hog:** workspace commands run under `systemd-run --user --scope` with `MemoryMax` + `MemorySwapMax=0`, so the kernel cgroup OOM-kills only the hog inside the scope without freezing your laptop.
- **Wipe screen/audio recall completely (`G15`):** run `laptop_recall` with `action: "wipe"` (deletes all rows, vacuums SQLite, removes the AES-256-GCM encryption key, and clears evidence frames).

## What an action reports

Every click, key press, scroll and element action waits until the screen is still (at most 2.5 s) and says what happened: changed, a small change, nothing,
still moving, or not readable. A dialog that opened is named; a sign-in or CAPTCHA is handed to you. The same action that changed nothing twice is refused the
third time, so a miss is not repeated for ever.

For a job of several steps the agent keeps a plan (`laptop_plan`). It is saved on disk, shown to the model on every request, and survives compaction, a restart
and a change of model. A step counts as done only after `laptop_verify` confirmed its expected result. A turn that ends with open steps goes on by itself as long
as each round finished another step; the time, step and cost budgets still stop it.
