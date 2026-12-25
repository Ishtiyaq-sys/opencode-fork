import { describe, expect } from "bun:test"
import fs from "node:fs/promises"
import { existsSync } from "node:fs"
import path from "path"
import { LaptopPlugin } from "@opencode/core/orchestration/laptop/plugin"
import { LaptopSandbox } from "@opencode/core/orchestration/laptop/sandbox"
import { Permission } from "@opencode/core/permission"
import { SessionMessage } from "@opencode/core/session/message"
import { Effect, Layer } from "effect"
import { withEnv } from "../fixture/env"
import { tmpdirScoped } from "../fixture/tmpdir"
import { testEffect } from "../lib/effect"
import { orchestrationLayer, ROUTING_FIXTURE_DIR } from "../lib/orchestration"
import { executeTool } from "../lib/tool"

const it = testEffect(Layer.empty)

// bwrap needs unprivileged user namespaces; some CI and sandboxed shells refuse them.
const bwrapWorks = () => {
  const bwrap = Bun.which("bwrap")
  if (!bwrap) return undefined
  const probe = Bun.spawnSync([bwrap, "--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", "true"])
  return probe.exitCode === 0 ? bwrap : undefined
}

const run = (bwrap: string, args: ReadonlyArray<string>, script: string, env: Record<string, string>) => {
  const proc = Bun.spawnSync([bwrap, ...args, "--", "/bin/sh", "-c", script], { env: { PATH: "/usr/bin:/bin", ...env } })
  return { code: proc.exitCode, out: proc.stdout.toString().trim() }
}

describe("G1: the bubblewrap profile", () => {
  it.live("mounts shallow paths first so secrets stay hidden and the workspace inside a hidden folder stays reachable", () =>
    Effect.sync(() => {
      const kinds: Record<string, LaptopSandbox.PathKind> = { "/h/.ssh": "dir", "/h/.netrc": "file", "/h/.opencode-harness": "dir" }
      const policy = LaptopSandbox.accessPolicy("full", { home: "/h", workspaceDir: "/h/.opencode-harness/ws/files" })
      const args = LaptopSandbox.bwrapArgs({ ...policy, network: "none" }, { home: "/h", kind: (file) => kinds[file] })
      const at = (...needle: string[]) =>
        args.findIndex((_, index) => needle.every((part, offset) => args[index + offset] === part))
      expect(args).toContain("--unshare-net")
      expect(at("--tmpfs", "/h")).toBeLessThan(at("--bind-try", "/h", "/h"))
      expect(at("--bind-try", "/h", "/h")).toBeLessThan(at("--tmpfs", "/h/.ssh"))
      expect(at("--ro-bind", "/dev/null", "/h/.netrc")).toBeGreaterThan(at("--bind-try", "/h", "/h"))
      expect(at("--tmpfs", "/h/.opencode-harness")).toBeLessThan(
        at("--bind-try", "/h/.opencode-harness/ws/files", "/h/.opencode-harness/ws/files"),
      )
      // Absent secrets need no mount.
      expect(at("--tmpfs", "/h/.aws")).toBe(-1)
      expect(LaptopSandbox.within("/h/.opencode-harness/ws/files/a", ["/h/.opencode-harness/ws/files"])).toBe(true)
      expect(LaptopSandbox.within("/h/other", ["/h/.opencode-harness/ws/files"])).toBe(false)
    }),
  )

  it.live("escape attempts fail: secrets unreadable, writes outside the workspace refused, per profile", () =>
    Effect.gen(function* () {
      const bwrap = bwrapWorks()
      if (!bwrap) return
      const dir = yield* tmpdirScoped()
      const home = path.join(dir.path, "home")
      const ws = path.join(home, ".opencode-harness", "workspaces", "w1", "files")
      yield* Effect.promise(async () => {
        await fs.mkdir(path.join(home, ".ssh"), { recursive: true })
        await fs.writeFile(path.join(home, ".ssh", "id_ed25519"), "PRIVATE")
        await fs.mkdir(path.join(home, "Documents"), { recursive: true })
        await fs.writeFile(path.join(home, "Documents", "note.txt"), "NOTE")
        await fs.mkdir(ws, { recursive: true })
      })
      const env = { HOME: home }
      const policyArgs = (profile: LaptopSandbox.AccessProfile) =>
        LaptopSandbox.bwrapArgs(LaptopSandbox.accessPolicy(profile, { home, workspaceDir: ws }), { home })

      for (const profile of ["workspace", "home-ro", "full"] as const) {
        const args = policyArgs(profile)
        expect(run(bwrap, args, `cat "$HOME/.ssh/id_ed25519"`, env).code, profile).not.toBe(0)
        expect(run(bwrap, args, `echo hi > "${ws}/out-${profile}" && cat "${ws}/out-${profile}"`, env).out, profile).toBe("hi")
      }
      expect(run(bwrap, policyArgs("workspace"), `cat "$HOME/Documents/note.txt"`, env).code).not.toBe(0)
      expect(run(bwrap, policyArgs("home-ro"), `cat "$HOME/Documents/note.txt"`, env).out).toBe("NOTE")
      expect(run(bwrap, policyArgs("home-ro"), `echo x > "$HOME/Documents/new.txt"`, env).code).not.toBe(0)
      expect(run(bwrap, policyArgs("full"), `echo x > "$HOME/Documents/new.txt"`, env).code).toBe(0)
      expect(run(bwrap, policyArgs("workspace"), `echo x > /etc/opencode-escape`, env).code).not.toBe(0)
      expect(run(bwrap, [...policyArgs("workspace"), "--unshare-net"], `cat /proc/net/route | wc -l`, env).out).toBe("1")
    }),
  )
})

describe("G1: the laptop agent's shell commands run sandboxed", () => {
  it.live("without bwrap the command is refused instead of running bare", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { laptop: true })
      const unsubscribe = yield* h.bus.listen((event) =>
        event.type === Permission.Event.Asked.type
          ? h.permissions.reply({ requestID: (event.data as Permission.Request).id, reply: "once" }).pipe(Effect.ignore)
          : Effect.void,
      )
      yield* Effect.addFinalizer(() => unsubscribe)
      const marker = path.join(dir.path, "ran")
      const result = yield* withEnv({ PATH: "/usr/bin/nonexistent" }, () =>
        executeTool(h.tools, {
          sessionID: h.caller.id,
          agent: LaptopPlugin.AGENT,
          messageID: SessionMessage.ID.make("msg_shell"),
          call: { type: "tool-call", id: "shell1", name: "shell", input: { command: `/usr/bin/touch ${marker}`, description: "t" } },
        }).pipe(Effect.exit),
      )
      expect(JSON.stringify(result)).toContain("bwrap is not installed")
      expect(yield* Effect.promise(() => fs.access(marker).then(() => true, () => false))).toBe(false)
    }),
  )
})

describe("G1: wiring", () => {
  it.live("the agent's shell commands and real-desktop launches pass through bwrap with the profile's mounts", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const bin = path.join(dir.path, "bin")
      const log = path.join(dir.path, "bwrap.log")
      yield* Effect.promise(async () => {
        await fs.mkdir(bin, { recursive: true })
        // A stand-in bwrap: records its arguments, then runs what follows `--` unconfined.
        await fs.writeFile(
          path.join(bin, "bwrap"),
          `#!/bin/sh\necho "$@" >> "${log}"\nwhile [ "$1" != "--" ]; do shift; done\nshift\nexec "$@"\n`,
          { mode: 0o755 },
        )
        await fs.writeFile(path.join(bin, "editor"), `#!/bin/sh\necho started >> "${dir.path}/editor.log"\n`, { mode: 0o755 })
      })
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { laptop: true })
      const unsubscribe = yield* h.bus.listen((event) =>
        event.type === Permission.Event.Asked.type
          ? h.permissions.reply({ requestID: (event.data as Permission.Request).id, reply: "once" }).pipe(Effect.ignore)
          : Effect.void,
      )
      yield* Effect.addFinalizer(() => unsubscribe)
      const call = (id: string, name: string, input: unknown) =>
        withEnv({ PATH: `${bin}:/usr/bin:/bin`, SECRET_TOKEN: "leak" }, () =>
          executeTool(h.tools, {
            sessionID: h.caller.id,
            agent: LaptopPlugin.AGENT,
            messageID: SessionMessage.ID.make(`msg_${id}`),
            call: { type: "tool-call", id, name, input },
          }),
        )
      const shell = yield* call("sh1", "shell", { command: 'echo "token=[$SECRET_TOKEN]"; pwd', description: "t" })
      const text = JSON.stringify(shell)
      expect(text).toContain("token=[]")
      expect((yield* call("launch", "laptop_system", { action: "launch", text: "editor" })).status).toBe("completed")
      const until = (check: () => Promise<boolean>) =>
        Effect.promise(async () => {
          for (let tries = 0; tries < 50 && !(await check()); tries++) await Bun.sleep(50)
        })
      yield* until(() => fs.readFile(path.join(dir.path, "editor.log"), "utf8").then(() => true, () => false))
      const lines = (yield* Effect.promise(() => fs.readFile(log, "utf8"))).trim().split("\n")
      expect(lines).toHaveLength(2)
      for (const line of lines) {
        expect(line).toContain("--unshare-pid")
        expect(line).toContain(`--tmpfs ${process.env.HOME}`)
      }
      expect(lines[1]).toContain(`--ro-bind-try ${path.join(bin, "editor")}`)
      // No workspace means live control of the real desktop: the home is visible read-only, not an empty tmpfs.
      for (const line of lines) expect(line).toContain(`--ro-bind-try ${process.env.HOME} ${process.env.HOME}`)
      // The shell has no allowlist proxy, so the default profile gives it no network; the app launch keeps the allowlist mode.
      expect(lines[0]).toContain("--unshare-net")
      expect(lines[1]).not.toContain("--unshare-net")
    }),
  )
})

describe("system_control", () => {
  it.live("with the owner's opt-in, a shell on the real desktop runs without bwrap", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const bin = path.join(dir.path, "bin")
      const log = path.join(dir.path, "bwrap.log")
      yield* Effect.promise(async () => {
        await fs.mkdir(bin, { recursive: true })
        await fs.writeFile(path.join(bin, "bwrap"), `#!/bin/sh\necho "$@" >> "${log}"\nexit 99\n`, { mode: 0o755 })
      })
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { laptop: { system_control: true } })
      const unsubscribe = yield* h.bus.listen((event) =>
        event.type === Permission.Event.Asked.type
          ? h.permissions.reply({ requestID: (event.data as Permission.Request).id, reply: "once" }).pipe(Effect.ignore)
          : Effect.void,
      )
      yield* Effect.addFinalizer(() => unsubscribe)
      const result = yield* withEnv({ PATH: `${bin}:/usr/bin:/bin` }, () =>
        executeTool(h.tools, {
          sessionID: h.caller.id,
          agent: LaptopPlugin.AGENT,
          messageID: SessionMessage.ID.make("msg_sc"),
          call: { type: "tool-call", id: "sc1", name: "shell", input: { command: "echo direct", description: "t" } },
        }),
      )
      expect(JSON.stringify(result)).toContain("direct")
      expect(existsSync(log)).toBe(false)
    }),
  )
})

