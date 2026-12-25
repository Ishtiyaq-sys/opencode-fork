import { expect, test } from "bun:test"
import { Effect } from "effect"
import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { CodeMode } from "../src/index.js"

// 2.0C long-session freeze: psychoscript warms its VM once per process, on the first VM that starts a cell. When that
// VM was restored from a session whose `globalThis` binding is unloaded, 0.17.0's warm-up loop spun forever on the
// unloaded-binding fault and blocked the event loop. The warm-up is per process, so the restore runs in a child.
test("the first cell after restoring a session with an unloaded globalThis runs in a fresh process", async () => {
  const blobs = new Map<string, Uint8Array>()
  const store = {
    put: (bytes: Uint8Array) => {
      const key = String(blobs.size)
      blobs.set(key, bytes)
      return key
    },
    get: (key: string) => blobs.get(key)!,
  }
  const runtime = CodeMode.make({ tools: {} })
  const session = runtime.experimental.session(undefined, { store })
  await Effect.runPromise(session.eval("globalThis.mark = 7; const big = 'x'.repeat(50000); return 1"))
  await Effect.runPromise(session.unload(["globalThis", "big"]))
  const state = CodeMode.toBytes(await Effect.runPromise(session.save()))

  const dir = mkdtempSync(path.join(tmpdir(), "cm-warmup-"))
  writeFileSync(path.join(dir, "state.bin"), state)
  for (const [key, bytes] of blobs) writeFileSync(path.join(dir, `blob-${key}`), bytes)
  const child = `
    import { Effect } from "effect"
    import { readFileSync } from "node:fs"
    import { CodeMode } from ${JSON.stringify(path.join(import.meta.dir, "../src/index.ts"))}
    const dir = ${JSON.stringify(dir)}
    const store = { put: () => "x", get: (key) => new Uint8Array(readFileSync(dir + "/blob-" + key)) }
    const session = await Effect.runPromise(
      CodeMode.make({ tools: {} }).experimental.restore(new Uint8Array(readFileSync(dir + "/state.bin")), { store }),
    )
    const out = await Effect.runPromise(session.program("return big.length + globalThis.mark", {}).run())
    console.log(JSON.stringify(out.ok === true ? out.value : out))
  `
  writeFileSync(path.join(dir, "child.ts"), child)
  const proc = Bun.spawn([process.execPath, path.join(dir, "child.ts")], { cwd: import.meta.dir, stdout: "pipe", stderr: "pipe" })
  const timer = setTimeout(() => proc.kill(), 10_000)
  const [code, stdout, stderr] = await Promise.all([proc.exited, new Response(proc.stdout).text(), new Response(proc.stderr).text()])
  clearTimeout(timer)
  expect({ code, stdout: stdout.trim(), stderr: stderr.slice(0, 500) }).toEqual({ code: 0, stdout: "50007", stderr: "" })
}, 20_000)
