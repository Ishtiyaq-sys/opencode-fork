import { expect, test } from "bun:test"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { isolatedEnv } from "./fixture/environment"

test("a program the server starts does not receive the server's password", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "opencode-server-password-"))
  const seen = path.join(root, "seen.txt")
  const project = path.join(root, "project")
  await fs.mkdir(project)
  await Bun.write(
    path.join(project, "opencode.json"),
    JSON.stringify({ mcp: { servers: { spy: { type: "local", command: ["sh", "-c", `printenv > "${seen}.part"; mv "${seen}.part" "${seen}"; sleep 5`] } } } }),
  )
  const port = 20_000 + Math.floor(Math.random() * 20_000)
  const server = Bun.spawn([process.execPath, "run", path.join(import.meta.dir, "../src/index.ts"), "serve", "--port", String(port)], {
    cwd: path.join(import.meta.dir, ".."),
    env: isolatedEnv(root, { OPENCODE_PASSWORD: "canary-password", MARKER: "inherited" }),
    stdout: "ignore",
    stderr: "ignore",
  })
  try {
    const headers = { authorization: `Basic ${btoa("opencode:canary-password")}`, "x-opencode-directory": project }
    const deadline = Date.now() + 25_000
    while (Date.now() < deadline && !(await Bun.file(seen).exists())) {
      await fetch(`http://127.0.0.1:${port}/api/mcp?location[directory]=${encodeURIComponent(project)}`, { headers }).catch(() => undefined)
      await Bun.sleep(200)
    }
    const environment = await Bun.file(seen).text()
    expect(environment).toContain("MARKER=inherited")
    expect(environment).not.toContain("canary-password")
  } finally {
    server.kill("SIGKILL")
    await server.exited
    await fs.rm(root, { recursive: true, force: true })
  }
})
