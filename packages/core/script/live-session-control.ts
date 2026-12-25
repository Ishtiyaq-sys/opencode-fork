/**
 * Live check of controlling a running session: steering it, switching its provider, and failing over from a dead one.
 * Runs against a scratch server and a throwaway folder whose opencode.json defines the providers `second` (a working
 * one) and `dead` (http://127.0.0.1:49912/v1, answered here with 503) and sets `experimental.fallback_model`:
 *   OC_URL=http://127.0.0.1:49911 OC_PASSWORD=... OC_DIR=/tmp/fixture OC_MODEL=omniroute/cx/gpt-5.6-terra-low bun script/live-session-control.ts
 */
import path from "node:path"

const env = (name: string) => process.env[name] ?? (console.error(`set ${name}`), process.exit(2))
const url = env("OC_URL")
const directory = env("OC_DIR")
const ref = (name: string) => ({ providerID: name.slice(0, name.indexOf("/")), id: name.slice(name.indexOf("/") + 1) })
const main = ref(env("OC_MODEL"))
const second = ref(process.env.OC_SECOND ?? "second/cx/gpt-6-luna-medium")
const headers = { authorization: `Basic ${btoa(`opencode:${env("OC_PASSWORD")}`)}`, "content-type": "application/json", "x-opencode-client": "tui", "x-opencode-directory": directory }

const call = async (method: string, place: string, body?: unknown) => {
  const response = await fetch(`${url}${place}`, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(180_000) })
  const text = await response.text()
  if (!response.ok) throw new Error(`${method} ${place}: ${response.status} ${text.slice(0, 300)}`)
  return text ? JSON.parse(text) : undefined
}
type Message = { type: string; text?: string; model?: { providerID: string; id: string }; content?: { type: string; text?: string; name?: string }[] }
const create = async (model: { providerID: string; id: string }): Promise<string> => (await call("POST", "/api/session", { model, location: { directory } })).data.id
const say = (id: string, text: string) => call("POST", `/api/session/${id}/prompt`, { text })
const idle = (id: string) => call("POST", `/api/experimental/session/${id}/wait`)
const messages = async (id: string): Promise<Message[]> => (await call("GET", `/api/session/${id}/message?order=asc&limit=200`)).data
const used = (list: Message[]) => list.filter((item) => item.type === "assistant").map((item) => `${item.model?.providerID}/${item.model?.id}`)
const reply = (list: Message[]) => list.findLast((item) => item.type === "assistant")?.content?.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("") ?? ""
const exists = (name: string) => Bun.file(path.join(directory, name)).exists()
const until = async (what: string, test: () => Promise<boolean>) => {
  for (const end = Date.now() + 90_000; Date.now() < end; await Bun.sleep(100)) if (await test()) return
  throw new Error(`timed out waiting for ${what}`)
}

const checks = {
  /** The first file exists, so the run is under way; the correction must change what the same run writes next. */
  steer: async () => {
    const id = await create(main)
    await say(id, "Create steer-1.txt, steer-2.txt, steer-3.txt and steer-4.txt, each holding the single word ALPHA. Run one separate shell command per file, each starting with `sleep 3;`, one after the other in separate tool calls.")
    await until("steer-1.txt", () => exists("steer-1.txt"))
    const early = !(await exists("steer-4.txt"))
    await say(id, "Correction: the word must be BRAVO, in all four files.")
    await idle(id)
    const words = await Promise.all([1, 2, 3, 4].map(async (n) => (await Bun.file(path.join(directory, `steer-${n}.txt`)).text()).trim()))
    return { ok: early && words.every((word) => word === "BRAVO"), detail: `${id} steered mid-run: ${early}, files: ${words.join(" ")}` }
  },
  /** The provider changes while a tool runs: later steps must use the new one and still know the conversation. */
  switch: async () => {
    const id = await create(main)
    await say(id, "The code word is HERON. Run the shell command `sleep 3; date > switch-1.txt`, then in a second tool call `sleep 3; date > switch-2.txt`, then reply with only the code word.")
    await until("switch-1.txt", () => exists("switch-1.txt"))
    await call("POST", `/api/session/${id}/model`, { model: second })
    await idle(id)
    const list = await messages(id)
    const models = used(list)
    return { ok: models[0]?.startsWith(`${main.providerID}/`) === true && models.at(-1)?.startsWith(`${second.providerID}/`) === true && reply(list).includes("HERON"), detail: `${id} ${models.join(" > ")}; reply: ${reply(list).slice(0, 60)}` }
  },
  /** A provider that answers only 503: the step moves to the configured fallback model and the prompt is answered. */
  failover: async () => {
    let refused = 0
    const dead = Bun.serve({ port: 49912, hostname: "127.0.0.1", fetch: () => (refused++, new Response('{"error":{"message":"down"}}', { status: 503 })) })
    const id = await create(ref("dead/down"))
    await say(id, "Reply with only the word OSPREY.")
    await idle(id)
    await dead.stop(true)
    const list = await messages(id)
    return { ok: refused > 0 && used(list).at(-1) === `${main.providerID}/${main.id}` && reply(list).includes("OSPREY"), detail: `${id} refused ${refused}x, then ${used(list).at(-1)}; reply: ${reply(list).slice(0, 60)}` }
  },
}

const results = await Promise.all(Object.entries(checks).map(async ([name, check]) => ({ name, ...(await check().catch((error) => ({ ok: false, detail: String(error) }))) })))
for (const item of results) console.log(`${item.ok ? "PASS" : "FAIL"} ${item.name}: ${item.detail}`)
process.exit(results.every((item) => item.ok) ? 0 : 1)
