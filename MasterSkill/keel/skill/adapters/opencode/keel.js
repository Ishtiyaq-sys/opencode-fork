// Keel adapter for OpenCode V2 (native plugin API: ctx.shell.hook / ctx.tool.hook / ctx.session.hook). Thin: decisions come from `keel host-hook --host opencode`.
// What it does:
//   1. every shell command (main agent, subagents, orchestration workers) gets KEEL_HOST=opencode, KEEL_SESSION=<OpenCode session> and the Keel launcher on PATH,
//      so `keel host` reports opencode, sessions never share the CLI's default "cli" session, and `keel ...` resolves without the model hunting for a path;
//   2. the gate Keel can enforce here: writes to Keel's own vault, database and core files are refused, whatever the tool calls its argument
//      (file_path, path, patch text, shell command, Code Mode code, relative paths). Calls that cannot be judged FAIL CLOSED; ordinary calls never spawn a process;
//   3. the Keel kernel (about 800 tokens) is added to the system prompt of every request unless an instructions file already carries it, so activation does not
//      depend on the model finding a skill, and it is rebuilt with each request, so compaction cannot drop it;
//   4. compaction keeps the open Keel task and active skills in the summary context (`keel api context.restore`).
// Not done on purpose: no per-call ledger spawn (cost), no stop gate (OpenCode cannot block a stop).
import { spawnSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { dirname, delimiter, resolve, sep } from "node:path"
import { homedir } from "node:os"

const KEEL = process.env.KEEL_BIN || "__KEEL__"
const HOME = homedir()
const PROTECTED = [`${HOME}/.local/share/keel`, process.env.KEEL_HOME].filter(Boolean).map((p) => resolve(p))
const MARKERS = [".local/share/keel", "vault/approved", "keel.db", "thresholds.json", ...PROTECTED]
const WRITERS = new Set(["write", "edit", "multiedit", "patch", "apply_patch", "shell", "bash", "codemode", "execute"])
const FREE_TEXT = new Set(["shell", "bash", "codemode", "execute"])    // arguments are a command or code, not a path
const KERNEL_MARK = "KEEL operating layer"
const OTHER_MARKS = [KERNEL_MARK, "# Keel with the OpenCode orchestration spine"]

const leaves = (v, out = [], depth = 0) => {
  if (depth > 6) return out
  if (typeof v === "string") out.push(v)
  else if (Array.isArray(v)) for (const x of v) leaves(x, out, depth + 1)
  else if (v && typeof v === "object") for (const x of Object.values(v)) leaves(x, out, depth + 1)
  return out
}
const inside = (abs) => PROTECTED.some((p) => abs === p || abs.startsWith(p + sep))
const withHome = (s) => (s === "~" ? HOME : s.startsWith("~/") ? HOME + s.slice(1) : s)

/** True when the call might touch Keel's protected files: then, and only then, the runtime judges it. */
function candidate(tool, input, cwd) {
  if (!WRITERS.has(tool)) return false
  const strings = leaves(input)
  if (strings.some((s) => MARKERS.some((m) => s.includes(m)))) return true
  if (inside(resolve(cwd)) ) return true                                   // a command or tool working inside Keel's state directory uses relative paths
  if (!FREE_TEXT.has(tool)) for (const s of strings) if (s.length < 4096 && !s.includes("\n") && inside(resolve(cwd, withHome(s)))) return true
  return false
}

function runtime(args, input, timeout) {
  const r = spawnSync(KEEL, args, { input, encoding: "utf8", timeout })
  if (r.error || r.status !== 0 || !r.stdout) throw new Error(`runtime unavailable (${r.error?.code || r.signal || "exit " + r.status})`)
  return JSON.parse(r.stdout)
}

let kernel
const loadKernel = () => {
  if (kernel !== undefined) return kernel
  try { kernel = readFileSync(`${dirname(KEEL)}/runtime/kernel/kernel.md`, "utf8").trim() } catch { kernel = "" }
  return kernel
}

// A plain { id, setup } default export is what OpenCode's module loader accepts; no @opencode/plugin import, which a file in ~/.config/opencode/plugins could not resolve.
export const KeelPlugin = {
  id: "keel",
  setup: async (ctx) => {
    await ctx.shell.hook("create.before", (event) => {
      event.env.KEEL_HOST = event.env.KEEL_HOST || "opencode"
      if (!event.env.KEEL_SESSION && event.env.OPENCODE_SESSION_ID) event.env.KEEL_SESSION = event.env.OPENCODE_SESSION_ID
      const bin = dirname(KEEL)
      const path = event.env.PATH || ""
      if (!path.split(delimiter).includes(bin)) event.env.PATH = path ? `${bin}${delimiter}${path}` : bin
    })
    await ctx.tool.hook("execute.before", (event) => {
      const cwd = ctx.location?.directory ?? process.cwd()
      if (!candidate(event.tool, event.input, cwd)) return                 // cheap filter: no process spawn for ordinary calls
      const payload = { event: "tool.execute.before", sessionID: event.sessionID, cwd, tool: event.tool, args: event.input }
      let reply
      try { reply = runtime(["host-hook", "--host", "opencode"], JSON.stringify(payload), 10000) }
      catch (e) { throw new Error(`Keel: could not check a call that may touch Keel's protected files (${e.message}); refusing (fail closed).`) }
      if (reply.deny) throw new Error(`Keel: ${reply.reason || "blocked"}`)
    })
    const addKernel = (event) => {
      const text = loadKernel()
      if (!text || !Array.isArray(event.system)) return
      if (event.system.some((p) => typeof p?.text === "string" && OTHER_MARKS.some((m) => p.text.includes(m)))) return   // an instructions file already carries it
      event.system.push({ type: "text", text })
    }
    const optional = async (name, fn) => { try { await ctx.session.hook(name, fn) } catch { /* an OpenCode build without this hook keeps the gates above */ } }
    await optional("context", addKernel)
    await optional("compaction", (event) => {
      addKernel(event)
      try {
        const r = runtime(["api", "--request", "-"], JSON.stringify({ api: "keel/1", method: "context.restore", session: String(event.sessionID), params: { max_chars: 1500 } }), 10000)
        const s = r.ok ? r.result : null
        if (!s || (!s.open_tasks.length && !s.active_skills.length)) return
        const lines = [...s.open_tasks.map((t) => t.digest), ...s.active_skills.map((a) => `active skill ${a.id}${a.acked ? " (acknowledged)" : ""}`)]
        event.system.push({ type: "text", text: `Keep in the compaction summary (Keel state, re-deliver with \`keel deliver\`; continue the open task, do not restart it):\n${lines.join("\n")}`.slice(0, 2400) })
      } catch { /* compaction proceeds without the Keel note */ }
    })
  },
}

export default KeelPlugin
