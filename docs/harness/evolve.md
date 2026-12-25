# Changing OpenCode with `/evolve`

> **Experimental.** The approval flow has tests, but parts of it have not been seen working end to end in the built program
> (see the [truth matrix](../audit/TRUTH_MATRIX.md)).

`/evolve` lets the harness change OpenCode itself, under your control.

```
/evolve <what to change>
   │
   ▼
contract ── you type the branch name to authorize it (a script or a model cannot)
   │
   ▼
its own copy: failing test first → fix → checks → live check → independent review
   │            (you can pause, steer or abort)
   ▼
verification on the built candidate ── pass ──▶ you approve the release
                                    ── fail ──▶ nothing changes
```

1. Type `/evolve <what to change>`. Name the package or file if you know it (`In packages/locale, ...`): that path becomes the scope,
   and only its tests run at each step.
2. Read the contract and type the branch name to authorize it.
3. The change is made in its own copy: a failing test first, then the fix, checks, a live check and an independent review.
4. Verification runs on the built candidate. Only when it passes can you approve the release.
5. `/evolve rollback` returns to a kept release. It is refused when the newer version changed the database. Each kept release takes
   about 4 GB on disk.

Other forms: `/evolve status`, `test`, `history`, `abort`. If the service restarts, the mission is kept but paused: authorize it again,
then start it. Agents cannot start `/evolve` themselves.
