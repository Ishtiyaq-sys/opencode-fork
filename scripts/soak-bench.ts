// Item 5.5: performance and soak benchmark of one opencode binary, against a scripted local model, so runs compare and cost nothing.
//   bun scripts/soak-bench.ts <binary> <label> [rounds]
// Env: SOAK_HOME (default ~/.cache/oc-perf), SOAK_SESSIONS (sessions per round, default 8), SOAK_IDLE (location idle timeout, default "10 seconds"),
// SOAK_HEAP=1 (memory held after a full collection, halfway and at the end; the snapshots slow the rounds after them, so not for timings).
// Own home, data and port: the installed service is untouched. Prints one JSON report and appends it to $SOAK_HOME/soak.jsonl.
// Exit code 1 when a check fails: an open request is lost, files, processes, threads or memory keep growing, or the database is damaged after a kill.
import { Database } from "bun:sqlite"
import { appendFile, mkdir, readdir, rm } from "fs/promises"
import os from "os"
import path from "path"

const [binary, label, roundsArg = "30"] = process.argv.slice(2)
if (!binary || !label) throw new Error("usage: bun scripts/soak-bench.ts <binary> <label> [rounds]")
const rounds = Number(roundsArg)
const heap = process.env.SOAK_HEAP === "1"
const perRound = Number(process.env.SOAK_SESSIONS ?? 8)
const base = process.env.SOAK_HOME ?? path.join(os.homedir(), ".cache/oc-perf")
const root = path.join(base, `soak-${label}`)
const at = (name: string) => path.join(root, name)
const password = crypto.randomUUID()

// ---- the scripted model: it answers by the marker in the newest user message, and stamps each token with its send time
const arrivals = new Map<string, number>()
let openStreams = 0
const encoder = new TextEncoder()
const textOf = (content: any): string => (typeof content === "string" ? content : (content ?? []).map((part: any) => part.text ?? "").join("\n"))
const model = Bun.serve({
  port: 0,
  idleTimeout: 255,
  async fetch(request) {
    if (!request.url.includes("/chat/completions")) return Response.json({ data: [{ id: "soak", object: "model" }] })
    const body: any = await request.json()
    const now = Date.now()
    const last = body.messages.at(-1)
    const asked = body.messages.filter((item: any) => item.role === "user").map((item: any) => textOf(item.content)).join("\n")
    const marks = [...asked.matchAll(/SOAK:(\w+):([\w-]+)/g)]
    const mark = marks.at(-1)
    // Only the agent's own request has tools; a title request also carries the person's words.
    if (mark && body.tools?.length && !arrivals.has(mark[2]!)) arrivals.set(mark[2]!, now)
    const kind = !body.tools?.length ? "text" : last?.role === "tool" ? "text" : (mark?.[1] ?? "text")
    const chunk = (delta: unknown, finish: string | null = null, usage?: unknown) =>
      encoder.encode(`data: ${JSON.stringify({ id: "c", object: "chat.completion.chunk", created: 0, model: "soak", choices: [{ index: 0, delta, finish_reason: finish }], ...(usage ? { usage } : {}) })}\n\n`)
    const input = Math.ceil(JSON.stringify(body.messages).length / 4)
    let gone = false
    openStreams++
    const closed = () => {
      if (!gone) openStreams--
      gone = true
    }
    request.signal.addEventListener("abort", closed)
    return new Response(
      new ReadableStream({
        async start(controller) {
          try {
            if (kind === "read") {
              controller.enqueue(chunk({ role: "assistant", tool_calls: [{ index: 0, id: `call_${crypto.randomUUID().slice(0, 8)}`, type: "function", function: { name: "read", arguments: JSON.stringify({ path: "notes.txt" }) } }] }))
              controller.enqueue(chunk({}, "tool_calls", { prompt_tokens: input, completion_tokens: 20, total_tokens: input + 20 }))
            }
            if (kind !== "read") {
              const count = kind === "slow" ? 600 : 40
              for (let i = 0; i < count && !gone; i++) {
                controller.enqueue(chunk({ role: "assistant", content: `word${i} @${Date.now()}@ ` }))
                await Bun.sleep(kind === "slow" ? 50 : 5)
              }
              controller.enqueue(chunk({}, "stop", { prompt_tokens: input, completion_tokens: count * 4, total_tokens: input + count * 4 }))
            }
            controller.enqueue(encoder.encode("data: [DONE]\n\n"))
            controller.close()
          } catch {
            // The server hung up: that is what a cancel looks like here.
          } finally {
            closed()
          }
        },
        cancel: closed,
      }),
      { headers: { "content-type": "text/event-stream" } },
    )
  },
})

// ---- the server under test
await rm(root, { recursive: true, force: true })
for (const name of ["home", "config/opencode", "data", "state", "cache", "run", "harness", "tmp", "fx"]) await mkdir(at(name), { recursive: true })
await Bun.write(
  at("config/opencode/opencode.json"),
  JSON.stringify({
    model: "soak/soak",
    autoupdate: false,
    permissions: [{ action: "*", resource: "*", effect: "allow" }],
    experimental: { location_idle_timeout: process.env.SOAK_IDLE ?? "10 seconds", executive_kernel: true },
    provider: { soak: { npm: "@ai-sdk/openai-compatible", options: { baseURL: `http://127.0.0.1:${model.port}/v1`, apiKey: "none" }, models: { soak: { name: "soak", limit: { context: 200_000, output: 8_000 } } } } },
  }),
)
const port = String(20000 + Math.floor(Math.random() * 20000))
const env = {
  HOME: at("home"), XDG_CONFIG_HOME: at("config"), XDG_DATA_HOME: at("data"), XDG_STATE_HOME: at("state"), XDG_CACHE_HOME: at("cache"),
  XDG_RUNTIME_DIR: at("run"), OPENCODE_HARNESS_HOME: at("harness"), TMPDIR: at("tmp"), LANG: "C.UTF-8", SHELL: "/bin/bash", USER: os.userInfo().username,
  PATH: process.env.PATH!, OPENCODE_PASSWORD: password, OPENCODE_CHANNEL: "local", OPENCODE_DISABLE_MODELS_FETCH: "1",
}
const headers = { authorization: `Basic ${btoa(`opencode:${password}`)}`, "content-type": "application/json" }
const url = `http://127.0.0.1:${port}`
const api = async (dir: string, method: string, route: string, body?: unknown): Promise<any> => {
  const response = await fetch(`${url}${route}`, {
    method,
    headers: { ...headers, "x-opencode-directory": dir },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(120_000),
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`${method} ${route}: ${response.status} ${text.slice(0, 200)}`)
  return text ? JSON.parse(text) : undefined
}
let server: ReturnType<typeof Bun.spawn>
const boot = async () => {
  const started = performance.now()
  server = Bun.spawn([binary, "serve", "--port", port], { cwd: at("fx"), env, stdout: Bun.file(at("server.log")), stderr: Bun.file(at("server.err")) })
  while (!(await fetch(`${url}/api/session?limit=1`, { headers }).then((item) => item.ok, () => false))) {
    if (performance.now() - started > 60_000) throw new Error(`the server did not answer: see ${at("server.err")}`)
    await Bun.sleep(5)
  }
  return performance.now() - started
}
process.on("exit", () => server?.kill("SIGKILL"))
const stop = async (signal: NodeJS.Signals) => {
  const started = performance.now()
  server.kill(signal)
  await server.exited
  return performance.now() - started
}

const children = async (pid: number): Promise<number> => {
  const direct = (await Promise.all((await readdir(`/proc/${pid}/task`).catch(() => [])).map((task) => Bun.file(`/proc/${pid}/task/${task}/children`).text().catch(() => "")))).join(" ").trim().split(/\s+/).filter(Boolean)
  return direct.length + (await Promise.all(direct.map((child) => children(Number(child))))).reduce((sum, item) => sum + item, 0)
}
const sample = async () => {
  const pid = server.pid
  const status = await Bun.file(`/proc/${pid}/status`).text()
  const field = (name: string) => Number(new RegExp(`${name}:\\s+(\\d+)`).exec(status)?.[1])
  const stat = (await Bun.file(`/proc/${pid}/stat`).text()).split(") ")[1]!.split(" ")
  const locations = await api(at("fx"), "GET", "/api/debug/location").then((value) => (value?.data ?? value)?.length, () => undefined)
  return { rssMb: Math.round(field("VmRSS") / 1024), anonMb: Math.round(field("RssAnon") / 1024), threads: field("Threads"), fds: (await readdir(`/proc/${pid}/fd`)).length, children: await children(pid), cpuSeconds: (Number(stat[11]) + Number(stat[12])) / 100, modelStreams: openStreams, locations }
}

/** Opens the event feed, as a terminal does. `latency` collects how long each token took from the model to this client. */
const subscribe = (latency?: number[]) => {
  const abort = new AbortController()
  const seen = { events: 0, connected: false }
  const done = fetch(`${url}/api/event`, { headers, signal: abort.signal })
    .then(async (response) => {
      let rest = ""
      const decoder = new TextDecoder()
      for await (const bytes of response.body!) {
        const now = Date.now()
        const lines = (rest + decoder.decode(bytes, { stream: true })).split("\n\n")
        rest = lines.pop()!
        for (const line of lines) {
          seen.connected = true
          seen.events++
          if (latency && line.includes('"session.text.delta"')) for (const stamp of line.matchAll(/@(\d{13})@/g)) latency.push(now - Number(stamp[1]))
        }
      }
    })
    .catch(() => undefined)
  return { seen, close: () => (abort.abort(), done) }
}
const quantile = (values: ReadonlyArray<number>, p: number) => {
  const sorted = values.toSorted((a, b) => a - b)
  return Number((sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] ?? 0).toFixed(1))
}
const spread = (values: ReadonlyArray<number>) => ({ n: values.length, p50: quantile(values, 0.5), p95: quantile(values, 0.95), max: quantile(values, 1) })

const project = async (name: string) => {
  const dir = at(`fx/${name}`)
  await Bun.write(path.join(dir, "notes.txt"), Array.from({ length: 60 }, (_, i) => `note ${i}`).join("\n"))
  Bun.spawnSync(["sh", "-c", "git init -q && git add -A && git -c user.name=b -c user.email=b@b commit -qm start"], { cwd: dir })
  return dir
}
const create = async (dir: string) => (await api(dir, "POST", "/api/session", { model: { providerID: "soak", id: "soak" }, location: { directory: dir } })).data.id as string
/** Sends a prompt and returns how long the harness took from the request to the model's first byte in: admission, routing and assembly. */
const ask = async (dir: string, id: string, kind: string) => {
  const nonce = crypto.randomUUID().slice(0, 12)
  const sent = Date.now()
  await api(dir, "POST", `/api/session/${id}/prompt`, { text: `SOAK:${kind}:${nonce}` })
  while (!arrivals.has(nonce)) {
    if (Date.now() - sent > 60_000) throw new Error(`prompt ${kind} never reached the model`)
    await Bun.sleep(1)
  }
  return arrivals.get(nonce)! - sent
}
/** The scripted answer ends with word39, so a cut or empty one is seen. */
const complete = (messages: any[]) => textOf(messages.filter((item) => item.type === "assistant").at(-1)?.content).includes("word39 ")
const wait = (dir: string, id: string) => api(dir, "POST", `/api/experimental/session/${id}/wait`)

// ---- 1. startup, idle
const problems: string[] = []
const cold = await boot()
const warm: number[] = []
for (let i = 0; i < 5; i++) {
  await stop("SIGTERM")
  warm.push(await boot())
}
await Bun.sleep(3_000)
const idleFrom = await sample()
await Bun.sleep(10_000)
const idle = await sample()

// ---- 2. latency, one session alone
const main = await project("main")
const first = await create(main)
const coldRoute = await ask(main, first, "text")
await wait(main, first)
const route: number[] = []
const alone: number[] = []
const watcher = subscribe(alone)
for (let i = 0; i < 20; i++) {
  route.push(await ask(main, first, i % 4 === 0 ? "read" : "text"))
  await wait(main, first)
}
await watcher.close()

// ---- 3. concurrency: sessions at once, and what each token costs then
const concurrency: Record<string, unknown> = {}
for (const count of [1, 4, 16]) {
  const latency: number[] = []
  const feed = subscribe(latency)
  const ids = await Promise.all(Array.from({ length: count }, () => create(main)))
  const started = performance.now()
  const routed = await Promise.all(ids.map((id) => ask(main, id, "text")))
  await Promise.all(ids.map((id) => wait(main, id)))
  concurrency[count] = { ms: Math.round(performance.now() - started), route: spread(routed), token: spread(latency) }
  await feed.close()
}

// ---- 4. soak: sessions in new folders, feeds that open and drop, cancels, compactions, removals
const samples: Array<Awaited<ReturnType<typeof sample>> & { round: number; ms: number }> = []
const cancelMs: number[] = []
const soakRoute: number[] = []
let prompts = 0
const steady = subscribe()
/** Memory the server still uses right after a full collection. Writing a heap snapshot collects first; the second call reads the result. */
const retained = async (name: string) => {
  const dump = () => api(at("fx"), "POST", `/api/debug/heap-dump?directory=${encodeURIComponent(at(`heap-${name}`))}`)
  await dump()
  const { memory } = await dump()
  return { heapMb: Math.round(memory.heapUsed / 1024 ** 2), externalMb: Math.round(memory.external / 1024 ** 2), rssMb: Math.round(memory.rss / 1024 ** 2) }
}
/** Waits until every idle folder is let go. */
const settle = async () => {
  let now = await sample()
  for (let i = 0; i < 45 && now.locations !== 0; i++) {
    await Bun.sleep(2_000)
    now = await sample()
  }
  if (now.locations !== 0) problems.push(`${now.locations} idle folders still loaded after 90 seconds`)
  return now
}
const kept: Array<Awaited<ReturnType<typeof retained>> & { sessions: number }> = []
for (let round = 0; round < rounds; round++) {
  const started = performance.now()
  const dirs = await Promise.all(Array.from({ length: 2 }, (_, i) => project(`r${round}-${i}`)))
  await Promise.all(
    Array.from({ length: perRound }, async (_, n) => {
      const dir = dirs[n % dirs.length]!
      const feed = subscribe()
      const id = await create(dir)
      soakRoute.push(await ask(dir, id, "read"))
      // Half of the clients vanish in the middle of the answer, then a new one connects.
      if (n % 2 === 0) await feed.close()
      await wait(dir, id)
      if (n % 4 === 1) {
        await ask(dir, id, "slow")
        const cancelled = performance.now()
        await api(dir, "POST", `/api/session/${id}/interrupt`)
        await wait(dir, id)
        const took = performance.now() - cancelled
        cancelMs.push(took)
        if (took > 5_000) problems.push(`round ${round}: a cancel took ${Math.round(took)} ms`)
        prompts++
      }
      if (n % 4 === 2) {
        await api(dir, "POST", `/api/session/${id}/compact`, {})
        await wait(dir, id)
      }
      const again = subscribe()
      await ask(dir, id, "text")
      await wait(dir, id)
      prompts += 2
      const messages = (await api(dir, "GET", `/api/session/${id}/message?order=asc&limit=200`)).data as any[]
      const failed = messages.find((item) => item.type === "assistant" && item.error && !/abort|interrupt|cancel/i.test(JSON.stringify(item.error)))
      if (failed) problems.push(`round ${round}: ${JSON.stringify(failed.error).slice(0, 200)}`)
      const expected = n % 4 === 1 ? 3 : 2
      const users = messages.filter((item) => item.type === "user").length
      if (users !== expected) problems.push(`round ${round}: ${users} of ${expected} prompts kept`)
      if (!complete(messages)) problems.push(`round ${round}: the last answer is not whole`)
      if (n % 4 === 3) await api(dir, "DELETE", `/api/session/${id}`)
      await Promise.all([feed.close(), again.close()])
    }),
  )
  // Twice, halfway and at the end, so a warm cache is not taken for a leak.
  if (heap && round === Math.floor(rounds / 2)) {
    await settle()
    kept.push({ sessions: (round + 1) * perRound, ...(await retained("half")) })
  }
  samples.push({ round, ms: Math.round(performance.now() - started), ...(await sample()) })
}
// Every folder must be let go once it has been idle.
const settled = await settle()
if (heap) kept.push({ sessions: rounds * perRound, ...(await retained("end")) })
if (!steady.seen.connected) problems.push("the steady event feed never connected")
await steady.close()
const third = Math.max(1, Math.floor(samples.length / 3))
const mean = (list: typeof samples, key: "rssMb" | "anonMb" | "fds" | "children" | "threads" | "ms") => Number((list.reduce((sum, item) => sum + item[key], 0) / list.length).toFixed(1))
const growth = Object.fromEntries((["rssMb", "anonMb", "fds", "children", "threads", "ms"] as const).map((key) => [key, { firstThird: mean(samples.slice(0, third), key), lastThird: mean(samples.slice(-third), key) }]))
if (alone.length === 0) problems.push("no token reached the event feed")
if (growth.threads!.lastThird > growth.threads!.firstThird + 8) problems.push("threads keep growing")
if (samples.length >= 30 && growth.anonMb!.lastThird > growth.anonMb!.firstThird * 2) problems.push("memory keeps growing")
if (settled.modelStreams > 0) problems.push(`${settled.modelStreams} model streams still open after the soak`)
if (settled.children > idle.children + 2) problems.push(`${settled.children} child processes left, ${idle.children} before`)
if (settled.fds > idle.fds + 30) problems.push(`${settled.fds} open files left, ${idle.fds} before`)

// ---- 5. a long history: 2,000 messages imported by prompts would take hours, so page through what the main session holds
const page: number[] = []
for (let i = 0; i < 20; i++) {
  const started = performance.now()
  await api(main, "GET", `/api/session/${first}/message?limit=100`)
  page.push(performance.now() - started)
}
const listing: number[] = []
for (let i = 0; i < 20; i++) {
  const started = performance.now()
  await api(main, "GET", "/api/session?limit=50")
  listing.push(performance.now() - started)
}

// ---- 6. a kill in the middle of work, then the same data again
const before = (await api(main, "GET", `/api/session/${first}/message?order=asc&limit=200`)).data.length as number
const victims = await Promise.all(Array.from({ length: 4 }, () => create(main)))
await Promise.all(victims.map((id) => ask(main, id, "slow")))
await stop("SIGKILL")
const afterKill = await boot()
const survived = (await api(main, "GET", `/api/session/${first}/message?order=asc&limit=200`)).data.length as number
if (survived !== before) problems.push(`the kill lost messages: ${before} before, ${survived} after`)
await Promise.all(victims.map(async (id) => {
  await wait(main, id)
  await ask(main, id, "text")
  await wait(main, id)
  const messages = (await api(main, "GET", `/api/session/${id}/message?order=asc&limit=200`)).data as any[]
  if (messages.filter((item) => item.type === "user").length !== 2 || !complete(messages)) problems.push(`session ${id} did not go on after the kill`)
}))
const stopMs = await stop("SIGTERM")
const dbFile = (await readdir(at("data/opencode"))).find((name) => name.endsWith(".db"))!
const file = path.join(at("data/opencode"), dbFile)
const walBytes = Bun.file(`${file}-wal`).size
const db = new Database(file, { readonly: true })
const integrity = (db.query("PRAGMA integrity_check").get() as any).integrity_check
const orphans = db.query("PRAGMA foreign_key_check").all().length
if (integrity !== "ok" || orphans > 0) problems.push(`database: ${integrity}, ${orphans} broken references`)
const tables = (db.query("SELECT name, sum(pgsize) AS bytes FROM dbstat GROUP BY name ORDER BY 2 DESC LIMIT 6").all() as { name: string; bytes: number }[]).map((item) => `${item.name} ${(item.bytes / 1024).toFixed(0)}K`)
db.close()
const errors = (await Bun.file(at("server.err")).text()).split("\n").filter((line) => /ERROR|Unhandled|SQLITE_BUSY/i.test(line)).length

const report = {
  label, binary, at: new Date().toISOString(), machine: `${os.cpus()[0]?.model} x${os.cpus().length}, ${Math.round(os.totalmem() / 1024 ** 3)} GB, load ${os.loadavg()[0]?.toFixed(1)}`,
  startupMs: { cold: Math.round(cold), warm: spread(warm), afterKill: Math.round(afterKill), stop: Math.round(stopMs) },
  idle: { ...idle, cpuPercent: Number((((idle.cpuSeconds - idleFrom.cpuSeconds) / 10) * 100).toFixed(2)) },
  promptToModelMs: { firstInFolder: coldRoute, warm: spread(route), soak: spread(soakRoute) },
  tokenToClientMs: spread(alone),
  concurrency, readMs: { messages: spread(page), sessions: spread(listing) },
  soak: { rounds, sessions: rounds * perRound, prompts, cancelMs: spread(cancelMs), growth, settled, retained: kept },
  database: { mb: Number((Bun.file(file).size / 1024 ** 2).toFixed(1)), walMb: Number((walBytes / 1024 ** 2).toFixed(1)), integrity, orphans, tables },
  serverErrorLines: errors, problems,
}
await Bun.write(at("samples.json"), JSON.stringify(samples))
await appendFile(path.join(base, "soak.jsonl"), JSON.stringify(report) + "\n")
console.log(JSON.stringify(report, null, 2))
process.exit(problems.length > 0 ? 1 : 0)
