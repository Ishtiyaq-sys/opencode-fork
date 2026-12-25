#!/usr/bin/env bun
/**
 * Token-free live check of Laptop Mode on this machine. Run on the KDE desktop, outside any sandbox:
 *   bun script/live-laptop-all.ts            (from packages/core)
 *   bun script/live-laptop-all.ts --chord    also waits 20 s for you to hold Ctrl+Alt+Esc
 * Every check uses the real code paths the agent's tools use, with no model. It prints PASS / FAIL / SKIP per check
 * and exits non-zero if any failed. It only touches its own nested desktop and a temporary harness home.
 */
import { spawn, spawnSync } from "child_process"
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "fs"
import { mkdtemp, rm, writeFile } from "fs/promises"
import os from "os"
import path from "path"
import { Effect } from "effect"
import { LaptopAtspi } from "../src/orchestration/laptop/atspi.ts"
import { LaptopInput } from "../src/orchestration/laptop/input.ts"
import { LaptopPanic } from "../src/orchestration/laptop/panic.ts"
import { LaptopSandbox } from "../src/orchestration/laptop/sandbox.ts"
import { LaptopVirtual } from "../src/orchestration/laptop/virtual.ts"
import { LaptopVision } from "../src/orchestration/laptop/vision.ts"
import { LaptopWait } from "../src/orchestration/laptop/wait.ts"

type Result = { readonly name: string; readonly status: "PASS" | "FAIL" | "SKIP"; readonly detail: string }
const results: Result[] = []
const record = (name: string, status: Result["status"], detail: string) => {
  results.push({ name, status, detail })
  console.log(`${status.padEnd(4)}  ${name}: ${detail}`)
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const waitFor = async (check: () => boolean, ms: number) => {
  const end = Date.now() + ms
  while (!check() && Date.now() < end) await sleep(100)
  return check()
}

const hasValue = (nodes: ReadonlyArray<LaptopAtspi.Node>, value: string): boolean =>
  nodes.some((node) => node.value === value || hasValue(node.children ?? [], value))

// Moves the dialog to the top-left corner without decorations, so window-relative bounds are screen points.
const pinToCorner = (caption: string) =>
  Effect.gen(function* () {
    const dir = yield* Effect.promise(() => mkdtemp(path.join(os.tmpdir(), "opencode-live-")))
    const file = path.join(dir, "pin.js")
    yield* Effect.promise(() =>
      writeFile(
        file,
        `for (const w of workspace.windowList()) { if (w.caption.indexOf(${JSON.stringify(caption)}) >= 0) { w.noBorder = true; w.frameGeometry = { x: 0, y: 0, width: w.frameGeometry.width, height: w.frameGeometry.height } } }\n`,
      ),
    )
    const kwin = ["--session", "--dest", "org.kde.KWin"]
    const loaded = yield* LaptopVision.exec("gdbus", ["call", ...kwin, "-o", "/Scripting", "-m", "org.kde.kwin.Scripting.loadScript", file, "livepin"])
    const id = /(\d+)/.exec(loaded)?.[1]
    yield* LaptopVision.exec("gdbus", ["call", ...kwin, "-o", `/Scripting/Script${id}`, "-m", "org.kde.kwin.Script.run"])
    yield* Effect.sleep("300 millis")
    yield* LaptopVision.exec("gdbus", ["call", ...kwin, "-o", "/Scripting", "-m", "org.kde.kwin.Scripting.unloadScript", "livepin"]).pipe(Effect.ignore)
    yield* Effect.promise(() => rm(dir, { recursive: true, force: true }))
  })

// ---- 1. nested desktop: start, type, read back, click, stop ----------------------------------------------------------
const nestedDesktop = Effect.gen(function* () {
  if (!LaptopVision.which("kwin_wayland") || !LaptopVision.which("kdialog")) {
    record("nested desktop", "SKIP", "kwin_wayland or kdialog is not installed")
    return
  }
  const display = yield* LaptopVirtual.start({ backend: "kwin", size: "800x600" })
  const kwinPid = display.pid
  const inDisplay = <A, E, R>(effect: Effect.Effect<A, E, R>) => effect.pipe(Effect.provideService(LaptopVision.DisplayEnv, display.env))
  record("nested desktop starts", kwinPid > 0 && alive(kwinPid) ? "PASS" : "FAIL", `kwin_wayland pid ${kwinPid}`)

  const dialog = yield* LaptopVirtual.launchIn(display, "kdialog", ["--title", "Live check", "--inputbox", "Type here", ""])
  // An input box nests its buttons deeper than a message box does.
  const field = yield* inDisplay(LaptopWait.waitForElement("kdialog", "button", "OK", { timeoutMs: 10000, depth: 14 }))
  if (!field.met) {
    const seen = yield* inDisplay(LaptopAtspi.tree("kdialog", 14)).pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<LaptopAtspi.Node>))
    const names = (nodes: ReadonlyArray<LaptopAtspi.Node>): string[] => nodes.flatMap((node) => [`${node.role}:${node.name}`, ...names(node.children ?? [])])
    record("dialog opens", "FAIL", `the OK button never appeared; the tree held: ${names(seen).slice(0, 25).join(", ") || "nothing"}`)
    return kwinPid
  }
  record("dialog opens", "PASS", "kdialog input box is in the nested desktop's accessibility tree")

  const driver = yield* inDisplay(LaptopInput.perform({ kind: "type", text: "ok123" })).pipe(Effect.result)
  record("typing goes through EIS", driver._tag === "Success" && driver.success === "eis" ? "PASS" : "FAIL", driver._tag === "Success" ? `driver ${driver.success}` : String(driver.failure))
  yield* Effect.sleep("400 millis")
  const tree = yield* inDisplay(LaptopAtspi.tree("kdialog", 10)).pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<LaptopAtspi.Node>))
  record("typed text reads back", hasValue(tree, "ok123") ? "PASS" : "FAIL", hasValue(tree, "ok123") ? 'a field holds value="ok123"' : "no element reported the typed text")

  yield* inDisplay(pinToCorner("Live check"))
  const button = yield* inDisplay(LaptopWait.waitForElement("kdialog", "button", "OK", { timeoutMs: 5000, depth: 14 }))
  if (button.met && button.value.bounds) {
    const x = button.value.bounds.x + button.value.bounds.width / 2
    const y = button.value.bounds.y + button.value.bounds.height / 2
    yield* inDisplay(LaptopInput.perform({ kind: "click", x, y })).pipe(Effect.ignore)
    const closed = yield* Effect.promise(() => waitFor(() => !alive(dialog), 5000))
    record("mouse click closes the dialog", closed ? "PASS" : "FAIL", closed ? `clicked (${Math.round(x)},${Math.round(y)}) over EIS` : "the dialog is still running")
  } else record("mouse click closes the dialog", "FAIL", "could not locate the OK button after pinning the window")
  return kwinPid
})

// ---- 2. sandbox -----------------------------------------------------------------------------------------------------
const sandbox = () => {
  const bwrap = LaptopVision.which("bwrap")
  if (!bwrap) return record("sandbox", "SKIP", "bwrap is not installed")
  const home = os.homedir()
  const work = mkdtempSync(path.join(os.tmpdir(), "opencode-live-sbx-"))
  const policy = LaptopSandbox.accessPolicy("workspace", { home, workspaceDir: work })
  const args = LaptopSandbox.bwrapArgs({ ...policy, network: "none" }, { home })
  const run = (script: string) => spawnSync(bwrap, [...args, "--", "/bin/sh", "-c", script], { encoding: "utf8", timeout: 15000 })
  const probe = run("true")
  if (probe.status !== 0) return record("sandbox", "SKIP", `bwrap cannot start here: ${probe.stderr.trim().split("\n")[0]}`)
  // Counts entries only; never reads a secret's contents.
  const ssh = run(`[ -z "$(ls -A "$HOME/.ssh" 2>/dev/null)" ] && echo hidden`)
  record("sandbox hides ~/.ssh", ssh.stdout.trim() === "hidden" ? "PASS" : "FAIL", ssh.stdout.trim() === "hidden" ? "the folder is empty inside the sandbox" : "entries are visible")
  // The sandbox's home is a throwaway folder, so the write itself may succeed; what matters is that your real home is untouched.
  run(`echo x > "$HOME/opencode-live-escape" 2>/dev/null; echo x > /etc/opencode-live-escape 2>/dev/null`)
  const leaked = existsSync(path.join(home, "opencode-live-escape")) || existsSync("/etc/opencode-live-escape")
  record("sandbox keeps writes off your real files", leaked ? "FAIL" : "PASS", leaked ? "a file appeared in your real home or /etc" : "nothing reached your home or /etc")
  const inside = run(`echo ok > "${work}/out" && cat "${work}/out"`)
  record("sandbox allows the workspace", inside.stdout.trim() === "ok" ? "PASS" : "FAIL", inside.stdout.trim() || inside.stderr.trim())
  const net = run(`cat /proc/net/route | wc -l`)
  record("sandbox has no network", net.stdout.trim() === "1" ? "PASS" : "FAIL", `${net.stdout.trim()} routes`)
}

// ---- 3. emergency stop: the real watchdog script on a stand-in server ------------------------------------------------
const stopChain = async (chord: boolean) => {
  if (!LaptopVision.which("python3")) return record("emergency stop", "SKIP", "python3 is not installed")
  const home = mkdtempSync(path.join(os.tmpdir(), "opencode-live-stop-"))
  const server = spawn("sleep", ["120"], { stdio: "ignore" })
  const victim = spawn("sleep", ["120"], { stdio: "ignore", env: { PATH: process.env.PATH ?? "", [LaptopVision.AGENT_MARKER]: String(server.pid) } })
  const bystander = spawn("sleep", ["120"], { stdio: "ignore" })
  const devices = chord ? await Effect.runPromise(LaptopPanic.readableDevices()) : []
  const watchdog = spawn("python3", ["-c", LaptopPanic.WATCHDOG_SCRIPT, home, String(server.pid), "30", "0", LaptopPanic.LISTENER_SCRIPT, ...devices], { stdio: "ignore" })
  try {
    await sleep(1200)
    const status = path.join(home, `watchdog-${server.pid}.json`)
    const seen = existsSync(status) ? (JSON.parse(readFileSync(status, "utf8")) as { devices: string[]; listener: boolean; shortcut?: boolean }) : undefined
    if (chord) {
      record("watchdog can read your keyboard", seen && seen.devices.length > 0 ? "PASS" : "FAIL", seen ? `${seen.devices.length} input device(s) opened` : "no status file")
      console.log("\n>>> Hold Ctrl+Alt+Esc now (20 seconds) <<<\n")
      const hit = await waitFor(() => existsSync(path.join(home, "KILL")), 20000)
      record("Ctrl+Alt+Esc chord", hit ? "PASS" : "FAIL", hit ? `sentinel written: ${readFileSync(path.join(home, "KILL"), "utf8").trim()}` : "no chord seen in 20 s")
    } else writeFileSync(path.join(home, "KILL"), "live check\n")
    const stopped = await waitFor(() => !alive(victim.pid!), 6000)
    record("a stop ends the agent's processes", stopped ? "PASS" : "FAIL", stopped ? "the marked process ended within seconds" : "it is still running")
    record("a stop leaves other processes alone", alive(bystander.pid!) ? "PASS" : "FAIL", alive(bystander.pid!) ? "an unmarked process survived" : "it was killed")
    record("KWin shortcut Meta+Alt+Esc", seen?.shortcut ? "PASS" : "SKIP", seen?.shortcut ? "loaded into KWin" : "not loaded (no PyGObject, gdbus or KWin session here)")
  } finally {
    for (const proc of [server, victim, bystander, watchdog]) proc.kill("SIGKILL")
  }
}

const main = async () => {
  const chord = process.argv.includes("--chord")
  const kwinPid = await Effect.runPromise(Effect.scoped(nestedDesktop).pipe(Effect.catch((error) => Effect.sync(() => record("nested desktop", "FAIL", String(error)))))).catch((error) =>
    record("nested desktop", "FAIL", String(error)),
  )
  if (typeof kwinPid === "number") {
    const gone = await waitFor(() => !alive(kwinPid), 5000)
    record("stopping the workspace ends KWin", gone ? "PASS" : "FAIL", gone ? "kwin_wayland is gone" : "still running")
  }
  sandbox()
  await stopChain(chord)
  const failed = results.filter((item) => item.status === "FAIL")
  console.log(`\n${results.filter((item) => item.status === "PASS").length} passed, ${failed.length} failed, ${results.filter((item) => item.status === "SKIP").length} skipped`)
  process.exitCode = failed.length > 0 ? 1 : 0
}

void main()
