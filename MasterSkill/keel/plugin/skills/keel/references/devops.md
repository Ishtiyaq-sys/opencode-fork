# DevOps, cloud, infrastructure (`devops`)

Static snapshot. Live provider status: `keel playbook devops` or `keel capabilities --domain devops`.

## Procedure
1. Inspect before changing (`terraform plan`, `kubectl get`, `systemctl --user status`).
2. Destructive/production actions need an approval token: `keel act begin <key>` and the user's go-ahead.
3. Verify with a health check/read-back after the change.

## Providers
- `cli/git`: version control
- `gh`: GitHub CLI
- `kubectl`: kubernetes (read first)
- `terraform`: IaC: plan only by default
- `podman`: containers (not installed)
- `systemctl`: user units

## Verify with
`keel check json`, `keel check fresh`

## Needs the user's go-ahead
apply/delete/deploy, credential use, anything billed
