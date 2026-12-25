# Desktop / OS control (KDE Wayland) (`desktop`)

Static snapshot. Live provider status: `keel playbook desktop` or `keel capabilities --domain desktop`.

## Procedure
1. Prefer a CLI/API for the app; fall back to GUI control only when none exists.
2. With computer-use-linux: `doctor` first; select by role/name (AT-SPI); verify the post-action state each time.
3. Not usable together with native Code Mode.

## Providers
- `recipe/spectacle-screenshot`: screen capture
- `computer-use-linux`: AT-SPI + input + window checks (MCP) (not installed; opt-in)
- `wl-copy`: clipboard
- `notify-send`: desktop notifications

## Verify with
`keel check image`

## Needs the user's go-ahead
every mutating GUI action on the user's session is asked first
