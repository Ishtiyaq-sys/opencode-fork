#!/usr/bin/env bun
/**
 * Token-free live check of the VM tier (`K1`): boots a real KVM guest and drives it through LaptopVm, with no model.
 *   bun script/live-laptop-vm.ts   (from packages/core; needs /dev/kvm, qemu-system-x86_64 and qemu-img)
 * The guest is a 512-byte boot sector that echoes typed keys, so nothing is downloaded and there is no network.
 */
import { spawn } from "child_process"
import { existsSync, readFileSync } from "fs"
import { mkdtemp, rm, writeFile } from "fs/promises"
import os from "os"
import path from "path"
import { Effect } from "effect"
import { LaptopVm } from "../src/orchestration/laptop/vm.ts"

const host = LaptopVm.probeVmHost()
if (!host.ready) {
  console.log(`SKIP  this machine cannot run a VM: missing ${host.missing.join(", ")}`)
  process.exit(0)
}
const dir = await mkdtemp(path.join(os.tmpdir(), "live-vm-"))
const failed: string[] = []
const check = (name: string, ok: boolean) => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}`)
  if (!ok) failed.push(name)
}
// mov ah,0; int 16h (read key); mov ah,0eh; int 10h (print it); jmp start
const sector = new Uint8Array(1024 * 1024)
sector.set([0xb4, 0x00, 0xcd, 0x16, 0xb4, 0x0e, 0xcd, 0x10, 0xeb, 0xf6])
sector.set([0x55, 0xaa], 510)
await writeFile(path.join(dir, "guest.raw"), sector)
const image = Bun.spawnSync(["qemu-img", "convert", "-f", "raw", "-O", "qcow2", path.join(dir, "guest.raw"), path.join(dir, "guest.qcow2")])
if (image.exitCode !== 0) throw new Error(`qemu-img: ${image.stderr.toString()}`)
const qmpSocket = path.join(dir, "qmp.sock")
const vm = spawn(
  host.qemuBinary!,
  [...LaptopVm.buildQemuArgs({ id: "live-vm", guestOs: "linux", diskImage: path.join(dir, "guest.qcow2"), qmpSocket, memoryMb: 1024, cpus: 1, networkPolicy: "none" })],
  { stdio: ["ignore", "ignore", "inherit"] },
)
const exited = new Promise<number | null>((resolve) => vm.on("exit", resolve))
try {
  for (let i = 0; i < 100 && !existsSync(qmpSocket); i++) await Bun.sleep(100)
  await Effect.gen(function* () {
    const workspace = yield* LaptopVm.createVmWorkspace({ qmpSocket, geometry: { width: 720, height: 400, scale: 1 } })
    const shots = { count: 0 }
    const screen = Effect.gen(function* () {
      yield* Effect.sleep("800 millis")
      const file = path.join(dir, `${shots.count++}.png`)
      yield* workspace.capture(file)
      // The text cursor blinks, so the same screen has two pictures: keep the hashes of a few.
      return Bun.hash(readFileSync(file)).toString()
    })
    const screens = Effect.all(Array.from({ length: 6 }, () => screen)).pipe(Effect.map((hashes) => new Set(hashes)))
    const same = (a: Set<string>, b: Set<string>) => [...a].some((hash) => b.has(hash))
    yield* Effect.sleep("4 seconds")
    const booted = yield* screens
    check("the guest boots and its screen is captured", booted.size > 0)
    yield* workspace.input({ kind: "type", text: "hello" })
    const typed = yield* screens
    check("typing reaches the guest", !same(booted, typed))
    const snapshot = yield* workspace.snapshot("typed")
    yield* workspace.input({ kind: "type", text: " more" })
    const more = yield* screens
    check("typing more changes the screen again", !same(typed, more))
    yield* workspace.revert(snapshot.id)
    check("a snapshot brings the earlier screen back", same(typed, yield* screens))
    yield* workspace.destroy()
  }).pipe(Effect.scoped, Effect.runPromise)
  check("destroying the workspace ends the VM", (await Promise.race([exited, Bun.sleep(5000).then(() => "running")])) !== "running")
} finally {
  vm.kill("SIGKILL")
  await rm(dir, { recursive: true, force: true })
}
process.exit(failed.length > 0 ? 1 : 0)
