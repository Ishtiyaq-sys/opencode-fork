# Specialists

Whom the orchestrator can hand work to: `AGENT_REGISTRY.tsv` (who), `MAP_occupation_task_dwa.tsv` (what each one does) and `packs/` (tools and checks of some fields).
`scripts/install-harness.sh` copies them to `~/.opencode-harness/agents`. To use a list of your own, set `experimental.orchestration.directory` to its folder.

## Source and licence

Occupations and tasks are taken from the [O*NET Database](https://www.onetcenter.org/database.html) by the U.S. Department of Labor, Employment and Training
Administration (USDOL/ETA), used under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). O*NET is a trademark of USDOL/ETA. The data was changed: leads,
levels and further roles were added. USDOL/ETA has not approved, endorsed or tested these changes. Some roles follow ISCO-08 of the International Labour Organization
and the activity codes of the U.S. Bureau of Labor Statistics.
