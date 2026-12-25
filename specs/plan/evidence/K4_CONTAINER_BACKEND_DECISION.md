# K4 — Container Backend Decision Record

- **Date:** 2026-12-07
- **Item:** `K4 · Container backend (optional)`
- **Decision:** **DEFERRED (not built now; build only if `G1` proves insufficient)**

## Host Probe Facts (2026-12-07)
- `bwrap`: `/usr/bin/bwrap` (present, live-verified in Phase 3 for `--unshare-net` and isolated execution)
- `systemd-nspawn`: `/usr/bin/systemd-nspawn` (present)
- `podman`: missing
- `docker`: missing
- `/dev/kvm`: present (`crw-rw-rw-`, hardware virtualization ready for `K1`)

## Rationale
1. **Tier 1 (Default — Nested KWin + `bwrap` + systemd user cgroups):** Zero image pull overhead, instant startup (<1s), direct visibility into the workspace directory, private Wayland/D-Bus/AT-SPI isolation (`A1`/`A6`), hard cgroup v2 memory/CPU/task caps (`F7`), and default-deny network namespace/allowlist proxy (`G9`).
2. **Tier 2 (Hard Isolation — QEMU/KVM VM via `K1`):** Separate kernel, disk, network, QMP out-of-band input, and instant `savevm`/`loadvm` snapshots for untrusted workloads or Windows guests (`K2`).
3. **Why Containers Sit Uncomfortably in Between:** Rootless containers cannot cleanly share the nested Wayland/AT-SPI desktop without punching holes back into host sockets, add multi-GB image management overhead, and still share the host kernel (weaker than `K1`).

## Re-open Criteria
Implement a `systemd-nspawn` / rootless container backend in `packages/core/src/orchestration/laptop/sandbox.ts` ONLY if:
- `G1` (Bubblewrap filesystem + mount isolation) proves insufficient for a concrete desktop workload, **and**
- `K1` (QEMU/KVM VM) is too heavy in RAM/boot time for that workload.
