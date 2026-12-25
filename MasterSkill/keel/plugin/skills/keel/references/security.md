# Cybersecurity & authorized analysis (`security`)

Static snapshot. Live provider status: `keel playbook security` or `keel capabilities --domain security`.

## Procedure
1. Confirm authorization and scope in writing before any active testing; passive code review needs none.
2. Prefer static analysis; run dynamic/malware work only in a disposable isolated environment (not set up here).
3. Report findings with evidence (file:line, reproduction, severity); label unconfirmed items as such.

## Providers
- `skill/differential-review`: review of changes for security
- `skill/variant-analysis`: find similar bugs
- `skill/entry-point-analyzer`: attack surface
- `skill/fp-check`: false-positive triage
- `skill/cvss-scoring`: severity
- `skill/codeql`: queries
- `skill/semgrep`: rules
- `skill/supply-chain-risk-auditor`: dependencies
- `skill/sharp-edges`: misuse-prone APIs
- `skill/binary-triage`: RE triage (needs Ghidra MCP)
- `semgrep`: SAST (not installed)
- `ghidra`: RE (not installed)

## Verify with
`keel check stubs`, `keel check json`

## Needs the user's go-ahead
any access to systems you do not own, credential use, network scanning
