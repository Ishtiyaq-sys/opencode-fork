# Automation & proactive jobs (`automation`)

Static snapshot. Live provider status: `keel playbook automation` or `keel capabilities --domain automation`.

## Procedure
1. Use deterministic detectors (file hash, etag, dir listing, argv); the model is invoked only when something changed.
2. Jobs are authority-limited (read_only/draft_only); external actions queue for approval.

## Providers
- `keel job (systemd user timers)`: deterministic detectors; model only on change
- `Monitor (native)`: in-session streams
- `/schedule (native)`: cloud routines
- `notify-send`: local alerts

## Needs the user's go-ahead
enabling timers, remote gateways
