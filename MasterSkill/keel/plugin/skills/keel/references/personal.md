# Personal assistant (`personal`)

Static snapshot. Live provider status: `keel playbook personal` or `keel capabilities --domain personal`.

## Procedure
1. Read freely; WRITE actions (send, create invites, book) are drafts until the user approves (`keel act begin`).
2. Read back after writing to verify.

## Providers
- `skill/obsidian-markdown`: notes
- `skill/obsidian-cli`: vault ops
- `skill/home-assistant-best-practices`: smart home
- `gws (Google Workspace CLI)`: calendar/gmail/drive; user OAuth (not installed; needs user OAuth)
- `claude.ai connectors`: Docs/Sheets/Slides/Drive when connected
- `notify-send`: notifications

## Needs the user's go-ahead
sending, inviting, booking, purchasing, OAuth connections
