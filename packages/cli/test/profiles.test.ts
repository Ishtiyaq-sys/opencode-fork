import { expect, test } from "bun:test"
import fs from "node:fs/promises"
import path from "node:path"
import { transpilerCache } from "./fixture/environment"
import { tmpdir } from "./fixture/tmpdir"

const entry = path.join(import.meta.dir, "../src/index.ts")

function profileEnv(home: string, profile: string) {
  return {
    PATH: process.env.PATH,
    HOME: home,
    TMPDIR: home,
    LANG: "C.UTF-8",
    BUN_RUNTIME_TRANSPILER_CACHE_PATH: transpilerCache,
    XDG_CACHE_HOME: path.join(home, "cache"),
    OPENCODE_DISABLE_FILEWATCHER: "true",
    OPENCODE_DISABLE_MODELS_FETCH: "true",
    OPENCODE_PROFILE: profile,
  }
}

async function start(home: string, profile: string) {
  const child = Bun.spawn([process.execPath, entry, "serve", "--service"], {
    env: profileEnv(home, profile),
    stdout: "pipe",
    stderr: "pipe",
  })
  const root = path.join(home, ".opencode-profiles", profile)
  const file = path.join(root, "state", "opencode", "service-local.json")
  const reader = child.stdout.getReader()
  const decoder = new TextDecoder()
  const read = async (text: string): Promise<void> => {
    if (text.includes("server listening on ")) return
    const chunk = await reader.read()
    if (chunk.done) throw new Error(`${profile} did not start: ${text}${await new Response(child.stderr).text()}`)
    return read(text + decoder.decode(chunk.value, { stream: true }))
  }
  await read("")
  const info: { url: string; password: string; pid: number } = await Bun.file(file).json()
  const call = (route: string, init: RequestInit = {}, password = info.password) =>
    fetch(new URL(route, info.url), {
      ...init,
      headers: { "content-type": "application/json", authorization: "Basic " + btoa(`opencode:${password}`) },
    })
  return { child, root, info, call }
}

const mode = async (place: string) => (await fs.stat(place)).mode & 0o777

test("two profiles run at once and share neither conversations, settings, passwords nor a stop", async () => {
  await using home = await tmpdir()
  const project = path.join(home.path, "project")
  await fs.mkdir(project)
  const [work, own] = await Promise.all([start(home.path, "work"), start(home.path, "own")])
  try {
    expect(work.info.url).not.toBe(own.info.url)
    expect(work.info.password).not.toBe(own.info.password)
    expect((await own.call("/api/info", {}, work.info.password)).status).toBe(401)
    expect((await work.call("/api/info", {}, own.info.password)).status).toBe(401)

    const create = (side: typeof work) =>
      side.call("/api/session", { method: "POST", body: JSON.stringify({ location: { directory: project } }) })
    const made = await Promise.all([work, own].flatMap((side) => Array.from({ length: 5 }, () => create(side))))
    expect(made.map((response) => response.status)).toEqual(made.map(() => 200))
    const ids = await Promise.all(made.map(async (response) => ((await response.json()) as { data: { id: string } }).data.id))
    expect(new Set(ids).size).toBe(10)
    const seen = await Promise.all([work, own].flatMap((side) => ids.map(async (id) => (await side.call(`/api/session/${id}`)).status)))
    expect(seen).toEqual([...Array(5).fill(200), ...Array(10).fill(404), ...Array(5).fill(200)])

    expect(
      await Promise.all(
        [work, own].flatMap((side) => ["data/opencode", "state/opencode", "harness"].map((place) => mode(path.join(side.root, place)))),
      ),
    ).toEqual(Array(6).fill(0o700))
    expect(await fs.readdir(path.join(home.path)).then((names) => names.includes(".opencode-harness"))).toBe(false)

    work.child.kill("SIGTERM")
    await work.child.exited
    expect((await own.call(`/api/session/${ids[5]}`)).status).toBe(200)
  } finally {
    for (const side of [work, own]) side.child.kill("SIGTERM")
    await Promise.all([work.child.exited, own.child.exited])
  }
}, 60_000)

test("a profile name that is not a plain word stops the start", async () => {
  await using home = await tmpdir()
  const child = Bun.spawn([process.execPath, entry, "--version"], { env: profileEnv(home.path, "../other"), stderr: "pipe", stdout: "ignore" })
  expect(await child.exited).toBe(1)
  expect(await new Response(child.stderr).text()).toContain("OPENCODE_PROFILE must be")
})
