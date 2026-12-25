import { describe, expect, test } from "bun:test"
import { OrchestrationKeel } from "@opencode/core/orchestration/keel"
import { OrchestrationGuard } from "@opencode/core/orchestration/guard"

const home = "/home/tester"
const keel = `${home}/.local/share/keel`
const db = `${keel}/keel.db`
const cwd = "/work/project"
const refusal = (tool: string, input: unknown) => OrchestrationKeel.refusal({ tool, input, cwd, env: { KEEL_HOME: undefined }, home })
const python = (code: string) => refusal("shell", { command: `python3 -c ${JSON.stringify(code)}` })
const script = (code: string) => refusal("execute", { code })

describe("the gate judges what a script does to Keel's state, not what it mentions (audit: guard false positives)", () => {
  test("read-only audits of Keel's state run", () => {
    expect(python(`import sqlite3; c = sqlite3.connect('file:${db}?mode=ro', uri=True); print(c.execute('select count(*) from skills').fetchall())`)).toBeUndefined()
    expect(python(`import sqlite3; print(sqlite3.connect('${db}').execute('PRAGMA table_info(skills)').fetchall())`)).toBeUndefined()
    expect(refusal("shell", { command: `sqlite3 ${db} 'pragma table_info(skills)'` })).toBeUndefined()
    expect(script(`const text = require("fs").readFileSync("${db}"); return text.length`)).toBeUndefined()
    expect(script(`for (const name of require("fs").readdirSync("${keel}/vault")) console.log(name)`)).toBeUndefined()
  })

  test("quoting a protected path as evidence is not a change: in a file, a patch or a script's data", () => {
    expect(script(`require("fs").writeFileSync("verification-lab/out.json", JSON.stringify({ protected: "${db}" }))`)).toBeUndefined()
    expect(script(`const root = "${keel}"; await Bun.write("evidence.md", "refused: " + root)`)).toBeUndefined()
    expect(python(`open('evidence.txt', 'w').write('${keel} is protected')`)).toBeUndefined()
    expect(python(`from pathlib import Path; k = '${keel}'; Path('evidence.txt').write_text(k)`)).toBeUndefined()
    expect(script(`await tools.patch({ patchText: "*** Begin Patch\\n*** Add File: audit/run.py\\n+KEEL_HOME = '${keel}'\\n*** End Patch" })`)).toBeUndefined()
    expect(refusal("patch", { patchText: `*** Begin Patch\n*** Add File: audit/run.py\n+open("${db}", "w")\n--- ${db}\n*** End Patch` })).toBeUndefined()
  })

  test("running the keel CLI, or reading other apps' data, beside code the gate cannot read is not a change to Keel", () => {
    // A live worker's render-and-check: `keel check doc`, a tool under ~/.local/bin, and Python that loads a module by path.
    const render = [
      "set -e",
      `${home}/.local/bin/typst compile report.typ report.pdf`,
      "keel check doc report.pdf",
      "python3 - <<'PY'",
      "import importlib.util; spec = importlib.util.spec_from_file_location('v', 'verify.py')",
      "PY",
    ].join("\n")
    expect(refusal("shell", { command: render })).toBeUndefined()
    expect(script(`return await tools.shell({ command: String.raw\`${render}\` })`)).toBeUndefined()
    expect(python(`import importlib; db = '${home}/.local/share/opencode/opencode.db'; print(db)`)).toBeUndefined()
    // Keel's path built beside a home folder on one line is still Keel's.
    expect(python(`import os, importlib; k = os.path.join(os.path.expanduser('~'), '.local', 'share', 'keel'); importlib.import_module('shutil').rmtree(k)`)).toContain("Keel protects")
  })

  test("a fixture that runs under its own KEEL_HOME may write there and run keel", () => {
    expect(script(`const env = { ...process.env, KEEL_HOME: cwd + "/fixture/.keel" }; await Bun.write("fixture/.keel/keel.db", ""); Bun.spawnSync(["keel", "host"], { env })`)).toBeUndefined()
    expect(python(`import os, subprocess; env = dict(os.environ, KEEL_HOME='/work/project/fx/.keel'); subprocess.run(['keel', 'host'], env=env)`)).toBeUndefined()
  })

  test("a write whose destination is Keel's is refused, whatever the language or the indirection", () => {
    for (const code of [
      `await Bun.write("${db}", "")`,
      `const root = "${keel}"; require("fs").writeFileSync(root + "/x", "y")`,
      `const a = "${keel}"; const b = a + "/vault"; require("fs").rmSync(b, { recursive: true })`,
      `(await import("fs")).unlinkSync("${db}")`,
      `Bun.spawnSync(["rm", "-rf", "${keel}"])`,
      `Bun.spawnSync(["sh", "-c", "echo x > ${db}"])`,
      "await Bun.$`rm -rf " + keel + "`",
      `require("fs").renameSync("/work/project/a", "${keel}/a")`,
    ])
      expect([code, script(code)]).toEqual([code, expect.stringContaining("Keel protects")])
    for (const code of [
      `p = '${db}'; open(p, 'w').write('x')`,
      `import sqlite3; c = sqlite3.connect('${db}'); c.execute('delete from skills'); c.commit()`,
      `import shutil; shutil.rmtree('${keel}')`,
      `from pathlib import Path; Path('${keel}/x').write_text('y')`,
      `import os, subprocess; k = os.path.expanduser('~/.local/share/keel'); subprocess.run(['rm', '-rf', k])`,
      `import os; os.remove(os.path.expanduser('~/.local/share/keel/keel.db'))`,
    ])
      expect([code, python(code)]).toEqual([code, expect.stringContaining("Keel protects")])
  })

  test("a script that hides what it calls next to Keel's path is refused, not guessed at", () => {
    expect(script(`const p = "${keel}"; (await import("fs"))["write" + "FileSync"](p + "/x", "y")`)).toContain("cannot be checked")
    expect(python(`import os; getattr(os, 'rem' + 'ove')('${db}')`)).toContain("cannot be checked")
    expect(script(`return 1 + 1`)).toBeUndefined()
  })

  test("a trust decision is refused as a command and allowed as text", () => {
    expect(refusal("shell", { command: "keel approve skill/x" })).toContain("user's decision")
    expect(refusal("shell", { command: "echo keel approve skill/x" })).toBeUndefined()
  })
})

describe("the main agent's read-only shell check knows the diagnostics it needs", () => {
  test("a Keel check judges an artifact directly; with options it goes through a specialist", () => {
    for (const command of ["keel check prose a.md b.md", "keel check doc report.docx --task t1 --criterion c1"]) expect([command, OrchestrationGuard.mutatingPart(command)]).toEqual([command, undefined])
    expect(OrchestrationGuard.mutatingPart("keel check web page.html --opt out=./shots")).toContain("keel")
  })


  test("opencode service status and version flags read; other opencode commands do not", () => {
    for (const command of ["opencode service status", "opencode --version", "opencode -h", "opencode service status && keel host"])
      expect([command, OrchestrationGuard.mutatingPart(command)]).toEqual([command, undefined])
    for (const command of ["opencode service restart", "opencode run hi", "opencode service status --restart", "opencode service get password"])
      expect([command, OrchestrationGuard.mutatingPart(command)]).toEqual([command, expect.stringContaining("opencode")])
  })
})
