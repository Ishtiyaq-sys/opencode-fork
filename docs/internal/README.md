# Internal notes

Design and planning notes kept for maintainers. They are not user documentation and can be out of date: they record plans, audits and
reviews at the time they were written. For how things work today, start at the [docs home](../README.md).

| File | What it is |
| --- | --- |
| [harness-architecture.md](harness-architecture.md) | The original harness plan and gap audit, written before most of it was built |
| [release.md](release.md) | How the public copy is made and published, and known advisories in dependencies |
| [security-review.md](security-review.md) | A hand-run security review sheet |
| [audit/DEFECTS.md](audit/DEFECTS.md) | Defects found in the 2026-12-23 audit, with their fixes and guards |
| [audit/VERIFICATION.md](audit/VERIFICATION.md) | The audit's verification report: workloads, hostile calls, failures, suites |

The audit's living documents stay in [`docs/audit`](../audit): the [truth matrix](../audit/TRUTH_MATRIX.md) (what works, with evidence),
the [architecture as built](../audit/ARCHITECTURE.md) and the generated [inventory](../audit/INVENTORY.md).
