# Skill creation & acquisition (`skills_acquisition`)

Static snapshot. Live provider status: `keel playbook skills_acquisition` or `keel capabilities --domain skills_acquisition`.

## Procedure
1. Existing capability insufficient? `keel find` abstains -> `keel find --discover "<need>"` lists reviewed-tier candidates as information only.
2. Acquisition never grants trust: quarantine -> scan -> review -> fixture test -> approve.

## Providers
- `skill/skill-builder`: docs/repos -> skill
- `skill-creator (native)`: author + eval skills
- `mcp2cli`: MCP/OpenAPI -> CLI
- `CLI-Anything`: app -> CLI harness

## Verify with
`keel check json`

## Needs the user's go-ahead
installing/running unreviewed code
