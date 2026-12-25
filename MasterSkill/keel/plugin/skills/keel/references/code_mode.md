# Tool execution & Code Mode (`code_mode`)

Static snapshot. Live provider status: `keel playbook code_mode` or `keel capabilities --domain code_mode`.

## Procedure
1. Use native Code Mode for many related tool calls; hooks and permission rules still apply to every inner call.
2. Large outputs are offloaded to evidence files by the Keel hook; read the file, never assume.

## Providers
- `Code Mode (native REPL)`: JS orchestration of tool calls; enable CLAUDE_CODE_EXPERIMENTAL_CODE_MODE=1 (terminal only)
- `Workflows (native)`: many-subagent fan-out; enable in /config on Pro
- `keel run`: argv-only recipes

## Verify with
`keel check json`
