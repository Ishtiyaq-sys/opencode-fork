# Game development (`games`)

Static snapshot. Live provider status: `keel playbook games` or `keel capabilities --domain games`.

## Procedure
1. A game counts as working only if a scripted playthrough reaches its goal state with zero runtime errors.
2. Capture screenshots at milestones and inspect.

## Providers
- `godot`: engine (headless runs) (not installed)
- `node/npm`: web games
- `cli/playwright-cli`: scripted playthrough

## Verify with
`keel check web`, `keel check image`
