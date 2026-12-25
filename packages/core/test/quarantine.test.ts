import { expect, test } from "bun:test"
import path from "node:path"
import { HarnessFirewall } from "@opencode/core/harness/firewall"
import { Quarantine } from "@opencode/core/quarantine"
import { tmpdir } from "./fixture/tmpdir"

// Without bubblewrap nothing runs here, on purpose.
const usable = (await HarnessFirewall.sandboxStatus()).available

test.skipIf(!usable)("runs with a bare environment and a throwaway home", async () => {
  process.env.QUARANTINE_SECRET = "s3cret"
  const result = await Quarantine.run(["/usr/bin/env"])
  expect(result.exitCode).toBe(0)
  expect(result.stdout).not.toContain("QUARANTINE_SECRET")
  expect(result.stdout).toMatch(/HOME=.*quarantine-/)
})

test.skipIf(!usable)("kills a command that runs past the limit", async () => {
  const result = await Quarantine.run(["/bin/sleep", "5"], { timeoutMs: 200 })
  expect(result.timedOut).toBe(true)
  expect(result.exitCode).toBeNull()
})

test.skipIf(!usable)("reaches neither the network nor the person's files, and still reads a script given to it", async () => {
  await using dir = await tmpdir()
  const outside = path.join(dir.path, "outside")
  const script = path.join(dir.path, "script.sh")
  await Bun.write(script, `echo mine > "$HOME/file" && cat "$HOME/file"\necho x > ${outside}\ncat /proc/net/dev | grep -vc lo:\n`)
  const result = await Quarantine.run(["/bin/sh", script])
  // Only the two header lines are left once the loopback device is dropped.
  expect(result.stdout).toBe("mine\n2\n")
  expect(result.stderr).toContain("Read-only file system")
  expect(await Bun.file(outside).exists()).toBe(false)
})
