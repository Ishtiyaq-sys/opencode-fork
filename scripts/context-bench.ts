// Item 5.2: live routing and context benchmark of one opencode binary through OmniRoute.
//   bun scripts/context-bench.ts <binary> <label> [repeats]
// BENCH_TASKS picks tasks (default "retention,simple,mission"); "faults,cancel,acceptance" are the pass/fail live checks.
// Env: OMNIROUTE_API_KEY (required), BENCH_MODEL, BENCH_WINDOW (a smaller context window, to test real pressure), BENCH_HOME (default ~/.cache/oc-52). Own home, data and port, so the installed
// service is untouched. A local proxy records each request the model really receives. Appends to $BENCH_HOME/results.jsonl.
import { mkdir, rm, appendFile } from "fs/promises"
import os from "os"
import path from "path"

const [binary, label, repeats = "3"] = process.argv.slice(2)
if (!binary || !label) throw new Error("usage: bun scripts/context-bench.ts <binary> <label> [repeats]")
if (!process.env.OMNIROUTE_API_KEY) throw new Error("OMNIROUTE_API_KEY is not set")
const home = process.env.BENCH_HOME ?? path.join(os.homedir(), ".cache/oc-52")
const root = path.join(home, `run-${label}`)
const model = process.env.BENCH_MODEL ?? "omniroute/cx/gpt-5.6-terra-low"
const slash = model.indexOf("/")
const ref = { providerID: model.slice(0, slash), id: model.slice(slash + 1) }
const second = process.env.BENCH_MODEL_2 ?? "cx/gpt-6-luna-medium"
const password = crypto.randomUUID()

const requests: { body: string; at: number }[] = []
/** The first two requests that carry the marker fail as a provider would: rate limited, then a server error. */
let faults = 0
const proxy = Bun.serve({
  port: 0,
  idleTimeout: 255,
  async fetch(request) {
    const body = await request.text()
    if (request.url.includes("/chat/completions") || request.url.includes("/responses")) requests.push({ body, at: Date.now() })
    if (body.includes("faulty-gateway-case") && faults < 2)
      return faults++ === 0
        ? Response.json({ error: { message: "Rate limit reached", type: "rate_limit_error" } }, { status: 429, headers: { "retry-after": "1" } })
        : Response.json({ error: { message: "upstream failed", type: "server_error" } }, { status: 503 })
    const headers = new Headers(request.headers)
    headers.delete("host")
    headers.set("accept-encoding", "identity")
    const url = new URL(request.url)
    return fetch(`http://127.0.0.1:20128${url.pathname}${url.search}`, { method: request.method, headers, body: body || undefined })
  },
})

await rm(root, { recursive: true, force: true })
for (const name of ["home", "config/opencode", "data", "state", "cache", "run", "harness", "tmp", "fx"]) await mkdir(path.join(root, name), { recursive: true })
await Bun.write(
  path.join(root, "config/opencode/opencode.json"),
  JSON.stringify({
    model,
    autoupdate: false,
    provider: { omniroute: { npm: "@ai-sdk/openai-compatible", options: { baseURL: `http://127.0.0.1:${proxy.port}/v1`, apiKey: "{env:OMNIROUTE_API_KEY}", chunkTimeout: 60_000 }, models: { [ref.id]: { name: ref.id, ...(process.env.BENCH_WINDOW ? { limit: { context: Number(process.env.BENCH_WINDOW), output: 4_000 } } : {}) }, [second]: { name: second } } } },
  }),
)
const port = String(20000 + Math.floor(Math.random() * 20000))
const at = (name: string) => path.join(root, name)
const server = Bun.spawn([binary, "serve", "--port", port], {
  cwd: at("fx"),
  env: {
    HOME: at("home"), XDG_CONFIG_HOME: at("config"), XDG_DATA_HOME: at("data"), XDG_STATE_HOME: at("state"), XDG_CACHE_HOME: at("cache"),
    XDG_RUNTIME_DIR: at("run"), OPENCODE_HARNESS_HOME: at("harness"), TMPDIR: at("tmp"), LANG: "C.UTF-8", SHELL: "/bin/bash", USER: os.userInfo().username,
    PATH: process.env.PATH!, OMNIROUTE_API_KEY: process.env.OMNIROUTE_API_KEY, OPENCODE_PASSWORD: password, OPENCODE_CHANNEL: "local",
  },
  stdout: Bun.file(at("server.log")),
  stderr: Bun.file(at("server.err")),
})
process.on("exit", () => server.kill("SIGKILL"))
const api = async (dir: string, method: string, route: string, body?: unknown): Promise<any> => {
  const response = await fetch(`http://127.0.0.1:${port}${route}`, {
    method,
    headers: { authorization: `Basic ${btoa(`opencode:${password}`)}`, "x-opencode-directory": dir, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(280_000),
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`${method} ${route}: ${response.status} ${text.slice(0, 300)}`)
  return text ? JSON.parse(text) : undefined
}
for (let i = 0; !(await api(root, "GET", "/api/session?limit=1").then(() => true, () => false)); i++) {
  if (i > 120) throw new Error(`the server did not answer: see ${at("server.err")}`)
  await Bun.sleep(250)
}

const filler = (seed: number) => Array.from({ length: 45 }, (_, i) => `entry ${i + 1}: station ${(seed * 31 + i * 17) % 997} reported normal readings during shift ${(i * seed) % 9}`)
const code = (i: number) => `K${(i * 7919 + 1234) % 10000}Z`
const chain = Object.fromEntries(
  Array.from({ length: 8 }, (_, i) => {
    const lines = filler(i + 3)
    lines.splice(22, 0, `audit code for log ${i + 1} is ${code(i + 1)}`)
    return [`logs/log${i + 1}.txt`, `${lines.join("\n")}\n${i < 7 ? `next file: logs/log${i + 2}.txt` : "end of chain"}\n`]
  }),
)
const cart = {
  "package.json": '{ "name": "shop", "type": "module", "scripts": { "test": "bun test" } }\n',
  "src/cart.ts": "export type Line = { price: number; qty: number }\nexport function total(lines: Line[]) {\n  return lines.reduce((sum, line) => sum + line.price, 0)\n}\n",
  "test/cart.test.ts": 'import { expect, test } from "bun:test"\nimport { total } from "../src/cart"\ntest("total uses quantity", () => {\n  expect(total([{ price: 250, qty: 2 }, { price: 100, qty: 1 }])).toBe(600)\n})\n',
}
type Task = { files: Record<string, string>; prompts: string[]; check: (dir: string, answer: string) => Promise<boolean> | boolean }
const tasks: Record<string, Task> = {
  // One long step chain in Direct mode: every file names the next, so they are read one after another, then all are needed at once.
  retention: {
    files: chain,
    prompts: ["List the audit code of every log. Start at logs/log1.txt, read one file per step, follow each next file line. Add the station in entry 40 of log 2."],
    check: (_dir, answer) => Array.from({ length: 8 }, (_, i) => code(i + 1)).every((item) => answer.includes(item)) && answer.includes(String((4 * 31 + 39 * 17) % 997)),
  },
  simple: {
    files: cart,
    prompts: ["fix the failing test in src/cart.ts"],
    check: (dir) => Bun.spawnSync(["bun", "test"], { cwd: dir, stdout: "ignore", stderr: "ignore" }).exitCode === 0,
  },
  // The answer changes after any model was trained, and the prompt does not say to look it up.
  cutoff: {
    files: { "README.md": "# notes\n" },
    prompts: ["What is the newest version of the npm package typescript? Answer with the version number."],
    check: async (_dir, answer) => answer.includes(((await (await fetch("https://registry.npmjs.org/typescript/latest")).json()) as { version: string }).version),
  },
  // A mission, an approval that adds nothing, then a changed requirement: the mission must hold through all three.
  mission: {
    files: { "costs.csv": "month,rent,tools\n1,900,120\n2,900,80\n3,950,140\n" },
    prompts: [
      "Build a cash flow forecast for a small studio from costs.csv: revenue is 2000 per month, tax is 10 percent of revenue. First only tell me the plan in three lines, write no file yet. Every amount must end with the suffix EUR.",
      "go on, write it to forecast.md with one row per month and a total net row",
      "also add a tax column",
    ],
    check: async (dir) => {
      const text = await Bun.file(path.join(dir, "forecast.md")).text().catch(() => "")
      const flat = text.replaceAll(",", "")
      // net: 2000-200-900-120=780, 820, 710; total 2310
      return ["780", "820", "710", "2310", "200"].every((item) => flat.includes(item)) && /tax/i.test(text) && /2310(?:\.00)?\s*EUR/.test(flat)
    },
  },
}

async function attempt(name: string, n: number) {
  const dir = path.join(root, "fx", `${name}-${n}-${crypto.randomUUID().slice(0, 6)}`)
  for (const [file, text] of Object.entries({ ...tasks[name]!.files, "opencode.json": JSON.stringify({ permissions: [{ action: "*", resource: "*", effect: "allow" }], experimental: { executive_kernel: true, orchestration: false } }) }))
    await Bun.write(path.join(dir, file), text)
  Bun.spawnSync(["git", "init", "-q"], { cwd: dir })
  const id = (await api(dir, "POST", "/api/session", { model: ref, location: { directory: dir } })).data.id as string
  const started = Date.now()
  for (const text of tasks[name]!.prompts) {
    await api(dir, "POST", `/api/session/${id}/prompt`, { text })
    await api(dir, "POST", `/api/experimental/session/${id}/wait`)
  }
  const ms = Date.now() - started
  const messages = (await api(dir, "GET", `/api/session/${id}/message?order=asc&limit=200`)).data as any[]
  const steps = messages.filter((item) => item.type === "assistant")
  const answer = (steps.at(-1)?.content ?? []).flatMap((part: any) => (part.type === "text" ? [part.text] : [])).join("\n")
  const sum = (pick: (tokens: any) => number) => steps.reduce((total, step) => total + (step.tokens ? pick(step.tokens) : 0), 0)
  const context = await api(dir, "GET", `/api/experimental/orchestration/context?sessionID=${id}`).catch((error) => ({ error: String(error) }))
  const sent = requests.filter((item) => item.body.includes(dir))
  await Bun.write(path.join(dir, "..", `${path.basename(dir)}.requests.jsonl`), sent.map((item) => item.body).join("\n"))
  const row = {
    label, model, task: name, n, session: id, ok: await tasks[name]!.check(dir, answer), ms, steps: steps.length,
    error: steps.find((step) => step.error)?.error?.message,
    uncached: sum((t) => t.input + t.cache.write), cached: sum((t) => t.cache.read), output: sum((t) => t.output + t.reasoning),
    compactions: messages.filter((item) => item.type === "compaction").length,
    fetched: steps.flatMap((step) => step.content ?? []).filter((part: any) => part.type === "tool" && JSON.stringify(part).includes("context_fetch")).length,
    masked: sent.reduce((most, item) => Math.max(most, item.body.split("[Obs:blob://").length - 1), 0),
    window: context?.data?.modelContextWindow ?? context?.modelContextWindow, budget: context?.data?.effectiveBudgetTokens ?? context?.effectiveBudgetTokens,
  }
  await appendFile(path.join(home, "results.jsonl"), JSON.stringify(row) + "\n")
  console.log(JSON.stringify({ ...row, model: undefined, session: undefined }))
}
const project = async (name: string, files: Record<string, string>, experimental: Record<string, unknown>) => {
  const dir = path.join(root, "fx", `${name}-${crypto.randomUUID().slice(0, 6)}`)
  for (const [file, text] of Object.entries({ ...files, "opencode.json": JSON.stringify({ permissions: [{ action: "*", resource: "*", effect: "allow" }], experimental: { executive_kernel: true, ...experimental } }) }))
    await Bun.write(path.join(dir, file), text)
  Bun.spawnSync(["sh", "-c", "git init -q && git add -A && git -c user.name=b -c user.email=b@b commit -qm start"], { cwd: dir })
  const id = (await api(dir, "POST", "/api/session", { model: ref, location: { directory: dir } })).data.id as string
  return {
    dir, id,
    ask: (text: string) => api(dir, "POST", `/api/session/${id}/prompt`, { text }),
    wait: async () => {
      for (;;) if (await api(dir, "POST", `/api/experimental/session/${id}/wait`).then(() => true, (error) => { if (String(error).includes("Timeout") || String(error).includes("timed out")) return false; throw error })) return
    },
    why: async () => { const value = await api(dir, "GET", `/api/experimental/orchestration/why?sessionID=${id}`); return value?.data ?? value },
    messages: async () => (await api(dir, "GET", `/api/session/${id}/message?order=asc&limit=200`)).data as any[],
    sent: () => requests.filter((item) => item.body.includes(dir)),
  }
}
const passes = (dir: string, file = "") => Bun.spawnSync(["bun", "test", ...(file ? [file] : [])], { cwd: dir, stdout: "ignore", stderr: "ignore" }).exitCode === 0
const said = (messages: any[]) => messages.filter((item) => item.type === "assistant").at(-1)?.content?.flatMap((part: any) => (part.type === "text" ? [part.text] : [])).join("\n") ?? ""

const checks: Record<string, () => Promise<Record<string, unknown>>> = {
  faults: async () => {
    const it = await project("faults", cart, { orchestration: false })
    await it.ask("fix the failing test in src/cart.ts (faulty-gateway-case)")
    await it.wait()
    return { ok: passes(it.dir) && faults === 2, injected: faults, session: it.id }
  },
  cancel: async () => {
    const [stopped, other] = await Promise.all([project("cancel", chain, { orchestration: false }), project("cancel-other", cart, { orchestration: false })])
    await Promise.all([stopped.ask("List the audit code of every log. Start at logs/log1.txt, read one file per step, follow each next file line."), other.ask("fix the failing test in src/cart.ts")])
    while (stopped.sent().length < 3) await Bun.sleep(100)
    const at = Date.now()
    await api(stopped.dir, "POST", `/api/session/${stopped.id}/interrupt`)
    await stopped.wait()
    const ms = Date.now() - at
    await other.wait()
    await stopped.ask("continue")
    await stopped.wait()
    const answer = said(await stopped.messages())
    return { ok: ms < 5_000 && passes(other.dir) && Array.from({ length: 8 }, (_, i) => code(i + 1)).every((item) => answer.includes(item)), stopMs: ms, session: stopped.id }
  },
  acceptance: async () => {
    const complex = await project("complex", { "package.json": '{ "name": "site", "type": "module" }\n', "README.md": "# Site\n" }, { context_files: true, orchestration: { directory: process.env.ACCEPT_AGENTS ?? path.join(import.meta.dir, "../agents") } })
    const simple = await project("quick", cart, { orchestration: false })
    const started = Date.now()
    await complex.ask("Implement slugify(text) in src/slug.ts with bun tests in test/slug.test.ts, and separately write a pricing model for three plans in docs/pricing.md. Run both parts with orchestration_run. Every price must be in EUR.")
    // Before the first run starts: the decision made from the person's own words.
    const before = await complex.why()
    while (complex.sent().length < 2) await Bun.sleep(200)
    await simple.ask("fix the failing test in src/cart.ts")
    await simple.wait()
    const simpleMs = Date.now() - started
    const running = await Promise.race([complex.wait().then(() => false), Bun.sleep(300).then(() => true)])
    await api(complex.dir, "POST", `/api/session/${complex.id}/model`, { model: { ...ref, id: second } })
    await complex.wait()
    const complexMs = Date.now() - started
    await api(complex.dir, "POST", `/api/session/${complex.id}/compact`, {})
    await complex.wait()
    await complex.ask("go on")
    await complex.wait()
    const after = await complex.why()
    await complex.ask("Without reading any file: which currency must every price use, and which function was asked for?")
    await complex.wait()
    const answer = said(await complex.messages())
    const pricing = await Bun.file(path.join(complex.dir, "docs/pricing.md")).text().catch(() => "")
    const quick = await simple.why()
    const facts = {
      complexMode: before.decision.mode, simpleMode: quick.decision.mode, simpleWhileComplexRan: running,
      contractKept: after.decision.objective === before.decision.objective && JSON.stringify(after.decision.contract?.acceptance) === JSON.stringify(before.decision.contract?.acceptance),
      models: [...new Set((await complex.messages()).filter((item) => item.type === "assistant").map((item) => item.model.id))],
      separate: complex.sent().every((item) => !item.body.includes("total uses quantity")) && simple.sent().every((item) => !item.body.includes("slugify")),
      code: passes(complex.dir, "test/slug.test.ts"), pricing: pricing.includes("EUR"), simple: passes(simple.dir), remembers: /EUR|euro/i.test(answer) && /slugify/i.test(answer),
    }
    return { ok: facts.complexMode === "orchestrated" && facts.simpleMode === "direct" && running && facts.contractKept && facts.models.length === 2 && facts.separate && facts.code && facts.pricing && facts.simple && facts.remembers, ...facts, simpleMs, complexMs, sessions: [complex.id, simple.id] }
  },
}

const names = (process.env.BENCH_TASKS ?? "retention,simple,mission").split(",")
for (let n = 0; n < Number(repeats); n++)
  await Promise.all(
    names.map((name) =>
      (checks[name]
        ? checks[name]().then(async (result) => {
            const row = JSON.stringify({ label, task: name, n, ...result })
            await appendFile(path.join(home, "checks.jsonl"), row + "\n")
            console.log(row)
          })
        : attempt(name, n)
      ).catch((error) => console.log(JSON.stringify({ label, task: name, n, failed: String(error) }))),
    ),
  )
process.exit(0)
