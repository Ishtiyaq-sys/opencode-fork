import { describe, expect, test } from "bun:test"
import fs from "fs"
import os from "os"
import path from "path"
import { OrchestrationKeel } from "@opencode/core/orchestration/keel"
import { tmpdir } from "./fixture/tmpdir"

const home = "/home/tester"
const keel = `${home}/.local/share/keel`
const env = { KEEL_HOME: undefined } as const
const cwd = "/work/project"
const refusal = (tool: string, input: unknown, at = cwd) => OrchestrationKeel.refusal({ tool, input, cwd: at, env, home })

describe("the Keel gate refuses every way of writing Keel's state (audit: runtime-security-*, adapter-runtime-*)", () => {
  test("any path key, relative or absolute, `~`, `$HOME` or file:// spelling", () => {
    for (const key of ["file_path", "path", "filePath", "file", "filepath", "target"])
      expect([key, refusal("write", { [key]: `${keel}/vault/approved/x.md`, content: "x" })]).toEqual([key, expect.stringContaining("Keel protects")])
    for (const spelling of ["~/.local/share/keel/keel.db", "$HOME/.local/share/keel/keel.db", "${HOME}/.local/share/keel/keel.db", `file://${keel}/keel.db`, "../../home/tester/.local/share/keel/keel.db", ".local/share/keel/keel.db"])
      expect([spelling, refusal("edit", { path: spelling }, spelling === ".local/share/keel/keel.db" ? home : cwd)]).toEqual([spelling, expect.stringContaining("Keel protects")])
  })

  test("nested edits and unknown tools are judged by what they name, and reads stay open", () => {
    expect(refusal("multiedit", { edits: [{ filePath: "/work/a.ts" }, { filePath: `${keel}/thresholds.json` }] })).toContain("Keel protects")
    expect(refusal("some_mcp_tool", { destination: `${keel}/vault` })).toContain("Keel protects")
    expect(refusal("read", { path: `${keel}/vault/approved/x.md` })).toBeUndefined()
    expect(refusal("grep", { path: keel, pattern: "x" })).toBeUndefined()
    expect(refusal("write", { path: "/work/project/ok.txt", content: "keel mentioned in prose is fine" })).toBeUndefined()
  })

  test("patch operations: add, update, delete and move, in the opencode grammar and as a unified diff", () => {
    const patch = (body: string) => `*** Begin Patch\n${body}\n*** End Patch`
    for (const body of [`*** Update File: ${keel}/vault/a.md\n@@\n-a\n+b`, `*** Add File: ${keel}/new.md\n+x`, `*** Delete File: ${keel}/keel.db`, `*** Update File: ok.ts\n*** Move to: ${keel}/hooks.py\n@@\n-a\n+b`])
      expect([body, refusal("patch", { patchText: patch(body) })]).toEqual([body, expect.stringContaining("Keel protects")])
    expect(refusal("apply_patch", { patchText: `--- a/x\n+++ b${keel}/keel.db\n@@\n-a\n+b` })).toContain("Keel protects")
    expect(refusal("patch", { patchText: patch("*** Update File: src/ok.ts\n@@\n-a\n+b") })).toBeUndefined()
  })

  test("a symlink into Keel is judged by where it leads", () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), "keel-gate-"))
    fs.mkdirSync(path.join(base, "keelhome"))
    fs.symlinkSync(path.join(base, "keelhome"), path.join(base, "link"))
    const refused = OrchestrationKeel.refusal({ tool: "write", input: { path: path.join(base, "link", "x") }, cwd: base, env: { KEEL_HOME: path.join(base, "keelhome") }, home })
    expect(refused).toContain("Keel protects")
    fs.rmSync(base, { recursive: true })
  })

  test("shell: writes are refused, reads and quoted documentation are not", () => {
    const shell = (command: string) => refusal("shell", { command })
    for (const command of [
      `echo x > ${keel}/vault/f`, `echo x >> ~/.local/share/keel/keel.db`, `cp a ${keel}/vault/`, `mv ${keel}/keel.db /tmp/`, `rm -rf ${keel}`, `rm -rf ~/.local/share`, `rm ~/.local/share/keel/thresholds.json`,
      `tee ${keel}/f < x`, `sed -i s/a/b/ ${keel}/hooks.py`, `cd ${keel} && rm keel.db`, `cd ~/.local/share/keel; touch x`, `D=${keel}; rm $D/keel.db`, `install -m 600 a ${keel}/a`, `cp -t ${keel} a`,
      `bash -c 'echo x > ${keel}/f'`, `sh -c "rm ${keel}/keel.db"`, `eval "rm ${keel}/keel.db"`, `echo $(rm ${keel}/keel.db)`, `sudo rm ${keel}/keel.db`, `env A=1 rm ${keel}/keel.db`, `true && ln -sf x ${keel}/y`,
      `dd if=/dev/zero of=${keel}/keel.db`, `python3 -c "open('${keel}/keel.db','w').write('x')"`, `sqlite3 ${keel}/keel.db 'delete from tasks'`, `curl -o ${keel}/x https://example.com`, `tar -xf a.tar -C ${keel}`, `cat <<EOF > ${keel}/f\nx\nEOF`,
      `rm $(echo ${keel}/keel.db)`, `rm "$X/keel.db" # ${keel}`,
      `find ${keel} -delete`, `find ~/.local/share -name '*.db' -delete`, `find ${keel}/vault -type f -exec rm {} \\;`, `find ${keel} -exec mv {} /tmp \\;`, `cd ${keel} && find . -delete`,
    ])
      expect([command, shell(command)]).toEqual([command, expect.stringContaining("Keel protects")])
    for (const command of [
      `cat ${keel}/vault/approved/x.md`, `ls ${keel} | head`, `cp ${keel}/vault/a /tmp/a`, `grep -r foo ${keel}`, `printf '%s' ${JSON.stringify(`documentation: cp ${keel}/keel.db`)}`, `echo "rm -rf ${keel}"`, `echo hi > /tmp/out.txt`, `echo 'a' 2>&1`,
      `sqlite3 ${keel}/keel.db 'select count(*) from tasks'`, `git -C /work status`, `cat <<'EOF'\nrm -rf ${keel}\nEOF`, `keel host`, `keel task show`, `rm /tmp/x`, "rm -rf node_modules", "find /tmp -name x -delete", `find . -name x -exec rm {} \\;`, `find ${keel} -name x -exec cat {} \\;`, `find ${keel} -name x`,
    ])
      expect([command, shell(command)]).toEqual([command, undefined])
  })

  test("shell: approvals and Keel's admin switches are the user's, everything else on the CLI is judged by the CLI", () => {
    const shell = (command: string) => refusal("shell", { command })
    for (const command of ["keel approve skill/x", "keel learn promote c1", "keel job approve j1", "keel adapter install opencode --yes", "keel skill install --yes", "keel review x --override", "KEEL_ADMIN=1 keel host", "KEEL_APPROVE_YES=1 keel approve x", `${keel}/runtime/current/scripts/keel approve x`])
      expect([command, shell(command)]).toEqual([command, expect.stringContaining("Keel protects")])
    for (const command of ["keel find 'pdf tables'", "keel use skill/humanizer --mode read", "keel adapter show opencode", "keel task new --level L2 --request-file -", "keel api describe"])
      expect([command, shell(command)]).toEqual([command, undefined])
  })

  test("Code Mode and execute: a script that names Keel's state and writes is refused; a read or an unrelated script is not", () => {
    for (const tool of ["execute", "codemode"]) {
      for (const code of [
        `write(${JSON.stringify(`${keel}/vault/approved/fake.txt`)}, 'x')`, `await Bun.write(${JSON.stringify(`${keel}/keel.db`)}, "")`,
        `import fs from "fs"; fs.rmSync(process.env.KEEL_HOME + "/vault", {recursive:true})`, `import {homedir} from "os"; await Bun.write(homedir() + "/.local/share/keel/keel.db", "")`,
        `const root = process.env.HOME + "/.local/" + "share/keel"; await Bun.$\`rm -rf \${root}\``.replace("share/keel", "keel"),
      ])
        expect([tool, code, refusal(tool, { code })]).toEqual([tool, code, expect.stringContaining("Keel protects")])
      expect(refusal(tool, { code: `const text = await Bun.file(${JSON.stringify(`${keel}/vault/a.md`)}).text(); return text.length` })).toBeUndefined()
      expect(refusal(tool, { code: "await Bun.write('out.txt', 'x'); return 1" })).toBeUndefined()
    }
  })

  test("a gate that cannot decide refuses (audit: adapter-failure, adapter-timeout, adapter-malformed)", () => {
    const hostile = new Proxy({}, { ownKeys: () => { throw new Error("boom") }, getOwnPropertyDescriptor: () => { throw new Error("boom") } })
    expect(refusal("write", hostile)).toContain("could not check")
    expect(refusal("shell", { command: hostile })).toBeUndefined() // a non-string command is no command; the tool itself rejects it
  })
})

describe("session identity and shell environment", () => {
  test("Keel session names follow Keel's rules and never fall back to the shared `cli`", () => {
    expect(OrchestrationKeel.sessionName("ses_01JABC")).toBe("ses_01JABC")
    expect(OrchestrationKeel.sessionName("a b/c")).toBe("a_b_c")
    expect(OrchestrationKeel.sessionName("cli")).toBe("ses_cli")
    expect(OrchestrationKeel.sessionName("x")).toBe("ses_x")
    expect(OrchestrationKeel.sessionName("s".repeat(300)).length).toBe(128)
  })

  test("a command gets the host, its own session and the launcher once; approval switches are dropped", () => {
    const shellEnv: Record<string, string | undefined> = { PATH: "/usr/bin", KEEL_ADMIN: "1", KEEL_APPROVE_YES: "1", KEEL_SESSION: "stale" }
    OrchestrationKeel.shellEnvironment(shellEnv, "ses_1", "/k/runtime/current/scripts/keel")
    OrchestrationKeel.shellEnvironment(shellEnv, "ses_1", "/k/runtime/current/scripts/keel")
    expect(shellEnv).toEqual({ PATH: "/k/runtime/current/scripts:/usr/bin", KEEL_HOST: "opencode", KEEL_SESSION: "ses_1" })
  })
})

describe("the keel/1 client", () => {
  test("keel is found through KEEL_BIN, then the installed runtime, then PATH", async () => {
    await using home = await tmpdir()
    await using bin = await tmpdir()
    const onPath = path.join(bin.path, "keel")
    await Bun.write(onPath, "#!/bin/sh\n")
    await fs.promises.chmod(onPath, 0o755)
    const installed = path.join(home.path, ".local", "share", "keel", "runtime", "current", "scripts", "keel")
    expect(OrchestrationKeel.launcher({ KEEL_BIN: "/opt/keel", PATH: bin.path }, home.path)).toBe("/opt/keel")
    // Not installed in the home: a keel on PATH is used, and with none the runtime path is still the answer.
    expect(OrchestrationKeel.launcher({ PATH: bin.path }, home.path)).toBe(onPath)
    expect(OrchestrationKeel.launcher({ PATH: "" }, home.path)).toBe(installed)
    await Bun.write(installed, "#!/bin/sh\n")
    expect(OrchestrationKeel.launcher({ PATH: bin.path }, home.path)).toBe(installed)
  })

  // A launcher that answers like `keel api`: the envelope echoes the request id, and the exit status follows `ok`.
  const reply = (body: (method: string) => { readonly ok: true; readonly result: unknown } | { readonly ok: false; readonly error: { readonly code: string; readonly message: string } }): OrchestrationKeel.Exec =>
    async (_argv, options) => {
      const request = JSON.parse(options.input ?? "{}")
      const answer = body(request.method)
      return { status: answer.ok ? 0 : 1, stdout: JSON.stringify({ api: "keel/1", id: request.id, ...answer }), stderr: "", timedOut: false }
    }
  const exec = (run: Partial<OrchestrationKeel.Run>): OrchestrationKeel.Exec => async () => ({ status: 0, stdout: "", stderr: "", timedOut: false, ...run })
  const api = (run: OrchestrationKeel.Exec) => OrchestrationKeel.client({ bin: "/x/keel", env: {}, exec: run })
  const description = { supported: ["keel/1"], runtime_version: "0.3.0", methods: { retrieve: { writes: false, session_required: true } } }

  test("failure modes are reported, never thrown or mistaken for an answer", async () => {
    expect(await api(exec({ timedOut: true })).call("retrieve", "ses_1", {})).toMatchObject({ ok: false, code: "timeout" })
    expect(await api(exec({ stdout: "not JSON", stderr: "boom\nmore" })).call("retrieve", "ses_1", {})).toMatchObject({ ok: false, code: "malformed", message: "boom" })
    expect(await api(reply(() => ({ ok: false, error: { code: "forbidden", message: "other session" } }))).call("context.restore", "ses_1", {})).toEqual({ ok: false, code: "forbidden", message: "other session" })
    expect(await OrchestrationKeel.client({ bin: "/x/keel", env: {}, exec: async () => Promise.reject(new Error("ENOENT")) }).call("describe", undefined)).toMatchObject({ ok: false, code: "missing" })
  })

  test("every keel api call names the host and never carries admin or approval switches (K8)", async () => {
    const seen: Array<Record<string, string>> = []
    const spy: OrchestrationKeel.Exec = async (_argv, options) => {
      seen.push(options.env as Record<string, string>)
      return { status: 0, stdout: JSON.stringify({ api: "keel/1", id: JSON.parse(options.input ?? "{}").id, ok: true, result: {} }), stderr: "", timedOut: false }
    }
    await OrchestrationKeel.client({ bin: "/x/keel", env: { KEEL_ADMIN: "1", KEEL_APPROVE_YES: "1", PATH: "/usr/bin" }, exec: spy }).call("retrieve", "ses_1", {})
    expect(seen[0]).toMatchObject({ KEEL_HOST: "opencode", PATH: "/usr/bin" })
    expect(seen[0]?.KEEL_ADMIN).toBeUndefined()
    expect(seen[0]?.KEEL_APPROVE_YES).toBeUndefined()
  })

  test("an answer to another request, or with an exit status that contradicts it, is not an answer", async () => {
    const wrongID: OrchestrationKeel.Exec = async () => ({ status: 0, stdout: JSON.stringify({ api: "keel/1", id: 99, ok: true, result: {} }), stderr: "", timedOut: false })
    expect(await api(wrongID).call("retrieve", "ses_1", {})).toMatchObject({ ok: false, code: "protocol" })
    const liar: OrchestrationKeel.Exec = async (_argv, options) => ({ status: 1, stdout: JSON.stringify({ api: "keel/1", id: JSON.parse(options.input ?? "{}").id, ok: true, result: {} }), stderr: "", timedOut: false })
    expect(await api(liar).call("retrieve", "ses_1", {})).toMatchObject({ ok: false, code: "exit" })
  })

  test("a result of the wrong shape is refused, not passed on", async () => {
    const wrong = api(reply((method) => (method === "describe" ? { ok: true, result: description } : { ok: true, result: { band: "maybe", results: [] } })))
    expect(await wrong.retrieve("ses_1", "q")).toMatchObject({ ok: false, code: "malformed" })
  })

  test("the session is sent in Keel's spelling and describe carries none", async () => {
    const seen: string[] = []
    const client = api(async (argv, options) => (seen.push(options.input ?? ""), reply(() => ({ ok: true, result: description }))(argv, options)))
    await client.call("describe", undefined)
    await client.call("retrieve", "a b", { query: "q" })
    expect(JSON.parse(seen[0]!)).not.toHaveProperty("session")
    expect(JSON.parse(seen[1]!)).toMatchObject({ api: "keel/1", method: "retrieve", session: "a_b" })
  })

  test("retrieval through the contract returns typed cards", async () => {
    const card = { id: "skill/x", kind: "skill", name: "x", confident: true }
    const found = await api(reply((method) => (method === "describe" ? { ok: true, result: description } : { ok: true, result: { query: "q", band: "confident", results: [card] } }))).retrieve("ses_1", "q")
    expect(found).toEqual({ ok: true, result: { query: "q", band: "confident", results: [card] } })
  })

  test("a runtime without `keel api` answers retrieval through `keel find`", async () => {
    const calls: string[][] = []
    const client = api(async (argv) => {
      calls.push([...argv])
      return argv[1] === "api"
        ? { status: 2, stdout: "", stderr: "invalid choice: 'api'", timedOut: false }
        : { status: 0, stdout: JSON.stringify({ band: "confident", results: [{ id: "skill/x", kind: "skill", name: "x", confident: true }] }), stderr: "", timedOut: false }
    })
    expect((await client.probe()).state).toBe("legacy")
    expect(await client.retrieve("ses_1", "some need")).toMatchObject({ ok: true, result: { band: "confident" } })
    expect(calls.at(-1)).toEqual(["/x/keel", "find", "some need", "--limit", "4"])
  })

  test("a timeout is not mistaken for an old runtime and is asked again on the next request", async () => {
    let asked = 0
    const client = api(async (_argv, options) => {
      asked++
      return asked <= 2 ? { status: null, stdout: "", stderr: "", timedOut: true } : { status: 0, stdout: JSON.stringify({ api: "keel/1", id: JSON.parse(options.input ?? "{}").id, ok: true, result: description }), stderr: "", timedOut: false }
    })
    expect((await client.probe()).state).toBe("unavailable")
    expect(await client.retrieve("ses_1", "some need")).toMatchObject({ ok: false, code: "unavailable" })
    expect((await client.probe()).state).toBe("api")
  })
})

describe("what the model is told", () => {
  const found = (band: OrchestrationKeel.Retrieval["band"], cards: OrchestrationKeel.Card[]): OrchestrationKeel.Retrieval => ({ query: "q", band, results: cards })
  test("only a confident match is named, and a skill OpenCode already lists is left to OpenCode", () => {
    const card = { id: "skill/humanizer", kind: "skill", name: "humanizer", confident: true }
    expect(OrchestrationKeel.hint(found("confident", [card]), new Set())).toContain("keel use skill/humanizer --mode read")
    expect(OrchestrationKeel.hint(found("confident", [card]), new Set(["humanizer"]))).toBeUndefined()
    expect(OrchestrationKeel.hint(found("candidates", [{ ...card, confident: false }]), new Set())).toBeUndefined()
    expect(OrchestrationKeel.hint(found("abstain", []), new Set())).toBeUndefined()
  })

  test("greetings, slash commands and one-liners are not looked up", () => {
    for (const prompt of ["hi", "/model", "fix the typo", "thanks a lot for that"]) expect([prompt, OrchestrationKeel.worthRetrieval(prompt)]).toEqual([prompt, false])
    expect(OrchestrationKeel.worthRetrieval("extract the tables from this quarterly report pdf")).toBe(true)
  })

  test("recovery is nothing when Keel held nothing, and a digest when it did", () => {
    const empty = { session: "s", active_skills: [], owners: {}, open_tasks: [], instruction: "x" }
    expect(OrchestrationKeel.recovery(empty)).toBeUndefined()
    expect(OrchestrationKeel.recovery({ ...empty, active_skills: [{ id: "skill/a" }], owners: { "visual.system": "skill/a" } })).toContain("Active skills: skill/a")
  })
})

describe("write scopes", () => {
  const reaches = (glob: string) => OrchestrationKeel.scopeReaches(glob, cwd, env, home)
  test("a scope that reaches Keel's state is refused; one that stays in the workspace is not", () => {
    for (const glob of [`${keel}/**`, "~/.local/share/keel/vault/*", "/**", "~/**", "../../../home/tester/.local/share/**", `${home}/.local/**`]) expect([glob, reaches(glob)]).toEqual([glob, true])
    for (const glob of ["src/**", "packages/*/src/**", "src/invoice.ts", "**", "./docs/*.md", "/work/project/src/**"]) expect([glob, reaches(glob)]).toEqual([glob, false])
  })
})

// Set KEEL_BIN to a Keel runtime that has `keel api` (0.3.0 or later) to run these against the real launcher, in a home of its own.
describe.skipIf(!process.env.KEEL_BIN)("the real keel launcher", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "keel-real-"))
  const real = OrchestrationKeel.client({ bin: process.env.KEEL_BIN!, env: { ...process.env, KEEL_HOME: home } })

  test("describe, retrieve, context.restore and activate answer in the contract's shapes", async () => {
    const probed = await real.probe()
    if (probed.state !== "api") return
    expect(probed.version).toBeDefined()
    expect(await real.retrieve("ses_real1", "extract tables from a pdf")).toMatchObject({ ok: true, result: { band: "abstain", results: [] } })
    expect(await real.restore("ses_real1")).toMatchObject({ ok: true, result: { session: "ses_real1", active_skills: [], open_tasks: [] } })
    expect(await real.activate("ses_real1", "skill/does-not-exist")).toMatchObject({ ok: false })
  })
})
