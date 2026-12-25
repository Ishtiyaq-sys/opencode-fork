import { afterAll, describe, expect, test } from "bun:test"
import path from "path"
import { Lsp } from "@opencode/core/lsp"
import { withTempDir } from "./fixture/tmpdir"
import { Effect } from "effect"

const config = { fake: { command: ["bun", path.join(import.meta.dir, "fixture/fake-lsp.ts")], extensions: [".zzz"] } }

afterAll(() => Lsp.closeAll())

describe("Lsp.note (C1)", () => {
  test("a file with an error gets a note, and fixing it clears the note on the next change", async () => {
    await Effect.runPromise(
      withTempDir((tmp) =>
        Effect.promise(async () => {
          const file = path.join(tmp.path, "a.zzz")
          const first = await Lsp.note({ file, text: "ok\nx BAD y\n", config })
          expect(first).toContain("LSP (fake): 1 error")
          expect(first).toContain("a.zzz:2:3 found BAD")
          // The same server answers a second change to the same file.
          expect(await Lsp.note({ file, text: "ok\nfine\n", config })).toBe("")
        }),
      ),
    )
  })

  test("shows five errors and counts the rest", async () => {
    await Effect.runPromise(
      withTempDir((tmp) =>
        Effect.promise(async () => {
          const note = await Lsp.note({ file: path.join(tmp.path, "b.zzz"), text: Array(7).fill("BAD").join("\n"), config })
          expect(note).toContain("7 errors")
          expect(note).toContain("…and 2 more")
        }),
      ),
    )
  })

  test("is silent for a missing program, a disabled entry, a type nobody serves, and lsp: false", async () => {
    const file = "/tmp/never/c.zzz"
    expect(await Lsp.note({ file, text: "BAD", config: { fake: { command: ["no-such-language-server-xyz"], extensions: [".zzz"] } } })).toBe("")
    expect(await Lsp.note({ file, text: "BAD", config: { fake: { disabled: true } } })).toBe("")
    expect(await Lsp.note({ file: "/tmp/never/c.unknown", text: "BAD", config })).toBe("")
    expect(await Lsp.note({ file, text: "BAD", config: false })).toBe("")
  })

  test("a server that never answers costs only the timeout", async () => {
    await Effect.runPromise(
      withTempDir((tmp) =>
        Effect.promise(async () => {
          const silent = { s: { command: ["bun", "-e", "setInterval(()=>{},1000)"], extensions: [".qqq"] } }
          const started = Date.now()
          expect(await Lsp.note({ file: path.join(tmp.path, "d.qqq"), text: "BAD", config: silent, timeoutMs: 300 })).toBe("")
          expect(Date.now() - started).toBeLessThan(2000)
        }),
      ),
    )
  })

  test("keeps only the servers used most recently, and starts a stopped one again when it is needed", async () => {
    await Effect.runPromise(
      withTempDir((tmp) =>
        Effect.promise(async () => {
          await Lsp.closeAll()
          const files = await Promise.all(
            Array.from({ length: Lsp.MAX_SERVERS + 2 }, async (_, index) => {
              const root = path.join(tmp.path, `project-${index}`)
              await Bun.write(path.join(root, "package.json"), "{}")
              return path.join(root, "a.zzz")
            }),
          )
          // Each server says how often it was started, so a kept one is told from a new one.
          const counted = { fake: { command: [...config.fake.command, `--starts=${path.join(tmp.path, "starts")}`], extensions: [".zzz"] } }
          const starts = async () => (await Bun.file(path.join(tmp.path, "starts")).text()).length
          const check = async (file: string) => expect(await Lsp.note({ file, text: "BAD", config: counted })).toContain("1 error")
          for (const file of files.slice(0, Lsp.MAX_SERVERS)) await check(file)
          await check(files[0]!)
          for (const file of files.slice(Lsp.MAX_SERVERS)) await check(file)
          expect(Lsp.running()).toBe(Lsp.MAX_SERVERS)
          // The first was used again before the limit was passed, so the second and third made room.
          await check(files[0]!)
          expect(await starts()).toBe(files.length)
          await check(files[1]!)
          expect(await starts()).toBe(files.length + 1)
          expect(Lsp.running()).toBe(Lsp.MAX_SERVERS)

          await Lsp.closeAll()
          const answers = await Promise.all(files.map((file) => Lsp.note({ file, text: "BAD", config })))
          expect(answers.filter((answer) => !answer.includes("1 error"))).toEqual([])
        }),
      ),
    )
  })

  test("a server that crashed is started again on the next change", async () => {
    await Effect.runPromise(
      withTempDir((tmp) =>
        Effect.promise(async () => {
          const crashes = { c: { command: ["bun", path.join(import.meta.dir, "fixture/fake-lsp.ts"), "--crash-on=DIE"], extensions: [".yyy"] } }
          const file = path.join(tmp.path, "e.yyy")
          // More crashes than the limit, but an answer after each: it stays in use, and no crash costs the timeout.
          for (let i = 0; i < 4; i++) {
            const started = Date.now()
            expect(await Lsp.note({ file, text: "DIE", config: crashes, timeoutMs: 20_000 })).toBe("")
            expect(Date.now() - started).toBeLessThan(10_000)
            expect(await Lsp.note({ file, text: "BAD", config: crashes })).toContain("1 error")
          }
        }),
      ),
    )
  })

  test.each(["", "await Lsp.closeAll()"])("a process that exits takes its servers with it (%s)", async (before) => {
    await Effect.runPromise(
      withTempDir((tmp) =>
        Effect.promise(async () => {
          // This server ignores the end of its input, as some do, so only a signal stops it.
          const stubborn = path.join(tmp.path, "stubborn.ts")
          await Bun.write(stubborn, `process.on("SIGTERM", () => {}); await Bun.write(${JSON.stringify(path.join(tmp.path, "pid"))}, String(process.pid)); setInterval(() => {}, 1000)`)
          const script = path.join(tmp.path, "main.ts")
          await Bun.write(
            script,
            `import { Lsp } from ${JSON.stringify(path.join(import.meta.dir, "../src/lsp.ts"))}
             await Lsp.note({ file: ${JSON.stringify(path.join(tmp.path, "f.xxx"))}, text: "", config: { s: { command: ["bun", ${JSON.stringify(stubborn)}], extensions: [".xxx"] } }, timeoutMs: 1500 })
             ${before}
             process.exit(0)`,
          )
          expect(await Bun.spawn(["bun", script], { stdout: "ignore", stderr: "inherit" }).exited).toBe(0)
          const pid = Number(await Bun.file(path.join(tmp.path, "pid")).text())
          await Bun.sleep(200)
          const alive = () => {
            try {
              return process.kill(pid, 0)
            } catch {
              return false
            }
          }
          const survived = alive()
          if (survived) process.kill(pid, "SIGKILL")
          expect(survived).toBe(false)
        }),
      ),
    )
  })
})
