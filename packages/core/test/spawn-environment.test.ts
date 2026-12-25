import { expect, test } from "bun:test"
import path from "node:path"

const packages = path.join(import.meta.dir, "../..")

/** The text of each `Bun.spawn(...)` call, without its closing bracket. */
const calls = (source: string) =>
  [...source.matchAll(/\bBun\.spawn(?:Sync)?\(/g)].map((match) => {
    const from = match.index + match[0].length
    let depth = 1
    let to = from
    while (depth > 0 && to < source.length) {
      depth += "([{".includes(source[to]!) ? 1 : ")]}".includes(source[to]!) ? -1 : 0
      to++
    }
    return source.slice(from, to - 1)
  })

test("a program started without `env` gets what the server was started with, its password too, although the server dropped it", async () => {
  const script = `delete process.env.OPENCODE_PASSWORD
    const seen = async (options) => (await new Response(Bun.spawn(["sh", "-c", "echo \\\${OPENCODE_PASSWORD:-clean}"], { stdout: "pipe", ...options }).stdout).text()).trim()
    console.log(await seen({}), await seen({ env: process.env }))`
  const child = Bun.spawn([process.execPath, "-e", script], { env: { ...process.env, OPENCODE_PASSWORD: "canary" }, stdout: "pipe" })
  expect((await new Response(child.stdout).text()).trim()).toBe("canary clean")

  const without: string[] = []
  for (const dir of ["core/src", "server/src", "cli/src", "util/src", "ai/src", "plugin/src", "codemode/src"])
    for await (const file of new Bun.Glob("**/*.ts").scan({ cwd: path.join(packages, dir), absolute: true }))
      if (!file.endsWith(".test.ts"))
        without.push(...calls(await Bun.file(file).text()).flatMap((call) => (/\benv\b/.test(call) ? [] : [`${path.relative(packages, file)}: ${call.slice(0, 80)}`])))
  expect(without).toEqual([])
})
