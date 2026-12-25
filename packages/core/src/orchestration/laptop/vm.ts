export * as LaptopVm from "./vm.js"

import crypto from "crypto"
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "fs"
import net from "net"
import os from "os"
import path from "path"
import { Effect, Option, Schema, Scope } from "effect"
import { LaptopAtspi } from "./atspi.js"
import { LaptopInput } from "./input.js"
import { LaptopVision } from "./vision.js"
import { LaptopWorkspace } from "./workspace.js"

/**
 * Full VM isolation tier (`K1` Linux guests, `K2` Windows guests via UI Automation):
 * - Speaks the real QEMU Machine Protocol (QMP) JSON-lines wire protocol over a Unix domain socket:
 *   `qmp_capabilities`, `input-send-event` (out-of-band mouse & keyboard with nothing needed inside the guest),
 *   `screendump` (PNG), and instant `savevm`/`loadvm` snapshots.
 * - Exposes a full `LaptopWorkspace.Workspace` backend (`backend: "vm"`) so benchmark tasks, snapshots, and rollback
 *   run identically inside a VM.
 * - Includes Windows guest configuration (`K2`: OVMF/TPM/VirtIO/SPICE + PowerShell UI Automation accessibility reader).
 */

export interface VmHostCapabilities {
  readonly kvmAvailable: boolean
  readonly qemuBinary?: string
  readonly qemuImgBinary?: string
  readonly viewerBinary?: string
  readonly ready: boolean
  readonly missing: ReadonlyArray<string>
}

export interface QmpClient {
  readonly execute: (command: string, args?: Readonly<Record<string, unknown>>) => Effect.Effect<unknown, LaptopVision.VisionError>
  readonly close: () => Effect.Effect<void>
}

const fail = (message: string) => new LaptopVision.VisionError({ message })

/** Probes `/dev/kvm`, QEMU, `qemu-img`, and SPICE/VNC viewers on this host (`K1`, `K2`). */
export const probeVmHost = (): VmHostCapabilities => {
  const kvmAvailable = existsSync("/dev/kvm")
  const qemuBinary = LaptopVision.which("qemu-system-x86_64")
  const qemuImgBinary = LaptopVision.which("qemu-img")
  const viewerBinary = ["remote-viewer", "spicy", "vncviewer"].map((name) => LaptopVision.which(name)).find(Boolean)
  const missing: string[] = [
    ...(!kvmAvailable ? ["/dev/kvm (enable VT-x/AMD-V in BIOS and load kvm_intel/kvm_amd)"] : []),
    ...(!qemuBinary ? ["qemu-system-x86_64 (install qemu-full / qemu-system-x86)"] : []),
    ...(!qemuImgBinary ? ["qemu-img"] : []),
    ...(!viewerBinary ? ["remote-viewer or spicy (install virt-viewer or spice-gtk)"] : []),
  ]
  return {
    kvmAvailable,
    ...(qemuBinary ? { qemuBinary } : {}),
    ...(qemuImgBinary ? { qemuImgBinary } : {}),
    ...(viewerBinary ? { viewerBinary } : {}),
    ready: kvmAvailable && Boolean(qemuBinary && qemuImgBinary),
    missing,
  }
}

/** Connects to a QEMU QMP Unix domain socket, completes `qmp_capabilities` handshake, and returns a typed client (`K1`). */
export const connectQmp = (
  socketPath: string,
  timeoutMs = 5000,
): Effect.Effect<QmpClient, LaptopVision.VisionError, Scope.Scope> =>
  Effect.acquireRelease(
    Effect.tryPromise({
      try: () =>
        new Promise<{ socket: net.Socket; send: (payload: object) => Promise<unknown> }>((resolve, reject) => {
          const socket = net.createConnection(socketPath)
          let buf = ""
          let greeted = false
          const waiters: Array<{ resolve: (v: unknown) => void; reject: (e: Error) => void }> = []

          const timer = setTimeout(() => {
            socket.destroy()
            reject(new Error(`QMP handshake timed out on ${socketPath}`))
          }, timeoutMs)

          const dispatchLine = (line: string) => {
            if (!line.trim()) return
            const parsed = JSON.parse(line) as { QMP?: unknown; event?: unknown; return?: unknown; error?: { desc?: string; class?: string } }
            if (parsed.QMP && !greeted) {
              greeted = true
              socket.write(`${JSON.stringify({ execute: "qmp_capabilities" })}\n`)
              return
            }
            if (parsed.event !== undefined) return
            const next = waiters.shift()
            if (!next) {
              clearTimeout(timer)
              resolve({ socket, send })
              return
            }
            if (parsed.error) next.reject(new Error(`QMP error (${parsed.error.class ?? "Generic"}): ${parsed.error.desc ?? "failed"}`))
            else next.resolve(parsed.return)
          }

          const send = (payload: object) =>
            new Promise<unknown>((res, rej) => {
              waiters.push({ resolve: res, reject: rej })
              socket.write(`${JSON.stringify(payload)}\n`)
            })

          socket.on("data", (chunk: Buffer) => {
            buf += chunk.toString("utf8")
            const lines = buf.split("\n")
            buf = lines.pop() ?? ""
            for (const line of lines) {
              try {
                dispatchLine(line)
              } catch (err) {
                clearTimeout(timer)
                reject(err instanceof Error ? err : new Error(String(err)))
              }
            }
          })
          socket.on("error", (err) => {
            clearTimeout(timer)
            while (waiters.length > 0) waiters.shift()?.reject(err)
            reject(err)
          })
        }),
      catch: (error) => fail(`QMP connection failed: ${String(error)}`),
    }),
    ({ socket }) =>
      Effect.sync(() => {
        socket.end()
        socket.destroy()
      }),
  ).pipe(
    Effect.map(
      ({ send, socket }): QmpClient => ({
        execute: (command, args) =>
          Effect.tryPromise({
            try: () => send(args ? { execute: command, arguments: args } : { execute: command }),
            catch: (error) => fail(`QMP ${command} failed: ${String(error)}`),
          }),
        close: () =>
          Effect.sync(() => {
            socket.end()
            socket.destroy()
          }),
      }),
    ),
  )

const QCODE_MAP: Readonly<Record<string, string>> = {
  ctrl: "ctrl",
  control: "ctrl",
  alt: "alt",
  shift: "shift",
  meta: "meta_l",
  super: "meta_l",
  enter: "ret",
  return: "ret",
  esc: "esc",
  escape: "esc",
  tab: "tab",
  space: "spc",
  backspace: "backspace",
  delete: "delete",
  up: "up",
  down: "down",
  left: "left",
  right: "right",
  "-": "minus",
  "=": "equal",
  ".": "dot",
  ",": "comma",
  "/": "slash",
  " ": "spc",
  "\n": "ret",
  "\t": "tab",
  ";": "semicolon",
  "'": "apostrophe",
  "[": "bracket_left",
  "]": "bracket_right",
  "\\": "backslash",
  "`": "grave_accent",
}

/** The US-layout key under each shifted symbol, at the same position in both strings. */
const SHIFTED = '!@#$%^&*()_+{}|:"<>?~'
const UNSHIFTED = "1234567890-=[]\\;',./`"

const toQcode = (key: string): string => {
  // A single character is a key of its own, space and newline included.
  const k = key.length === 1 ? key.toLowerCase() : key.toLowerCase().trim()
  return QCODE_MAP[k] ?? k
}

const absCoord = (val: number, max: number) => Math.max(0, Math.min(32767, Math.round((val / Math.max(1, max)) * 32767)))

/** Translates a `LaptopInput.Action` into QEMU QMP `input-send-event` payloads (`K1`, `K2`). */
export const actionToQmpEvents = (
  action: LaptopInput.Action,
  geometry: { readonly width: number; readonly height: number },
): ReadonlyArray<Readonly<Record<string, unknown>>> => {
  const moveEvents = (x: number, y: number) => [
    { type: "abs", data: { axis: "x", value: absCoord(x, geometry.width) } },
    { type: "abs", data: { axis: "y", value: absCoord(y, geometry.height) } },
  ]
  const btn = (button?: LaptopInput.Button) => (button === "right" ? "right" : button === "middle" ? "middle" : "left")
  if (action.kind === "move" || action.kind === "hover") return moveEvents(action.x, action.y)
  if (action.kind === "mouse_down") return [...moveEvents(action.x, action.y), { type: "btn", data: { down: true, button: btn(action.button) } }]
  if (action.kind === "mouse_up") return [...moveEvents(action.x, action.y), { type: "btn", data: { down: false, button: btn(action.button) } }]
  if (action.kind === "click") {
    const count = Math.max(1, action.count ?? 1)
    const button = btn(action.button)
    return [
      ...moveEvents(action.x, action.y),
      ...Array.from({ length: count }, () => [
        { type: "btn", data: { down: true, button } },
        { type: "btn", data: { down: false, button } },
      ]).flat(),
    ]
  }
  if (action.kind === "drag") {
    return [
      ...moveEvents(action.x, action.y),
      { type: "btn", data: { down: true, button: "left" } },
      ...moveEvents(action.toX, action.toY),
      { type: "btn", data: { down: false, button: "left" } },
    ]
  }
  if (action.kind === "scroll") {
    const dir = action.dy >= 0 ? "wheel-down" : "wheel-up"
    const ticks = Math.max(1, Math.min(20, Math.abs(Math.round(action.dy))))
    return Array.from({ length: ticks }, () => [
      { type: "btn", data: { down: true, button: dir } },
      { type: "btn", data: { down: false, button: dir } },
    ]).flat()
  }
  if (action.kind === "key_down") return [{ type: "key", data: { down: true, key: { type: "qcode", data: toQcode(action.key) } } }]
  if (action.kind === "key_up") return [{ type: "key", data: { down: false, key: { type: "qcode", data: toQcode(action.key) } } }]
  if (action.kind === "hotkey") {
    const parts = action.keys.split("+").map((p) => toQcode(p)).filter(Boolean)
    return [
      ...parts.map((q) => ({ type: "key", data: { down: true, key: { type: "qcode", data: q } } })),
      ...parts.toReversed().map((q) => ({ type: "key", data: { down: false, key: { type: "qcode", data: q } } })),
    ]
  }
  return [...action.text].flatMap((ch) => {
    const symbol = SHIFTED.indexOf(ch)
    const upper = symbol >= 0 || (ch >= "A" && ch <= "Z")
    const q = toQcode(symbol >= 0 ? UNSHIFTED[symbol]! : ch)
    return upper
      ? [
          { type: "key", data: { down: true, key: { type: "qcode", data: "shift" } } },
          { type: "key", data: { down: true, key: { type: "qcode", data: q } } },
          { type: "key", data: { down: false, key: { type: "qcode", data: q } } },
          { type: "key", data: { down: false, key: { type: "qcode", data: "shift" } } },
        ]
      : [
          { type: "key", data: { down: true, key: { type: "qcode", data: q } } },
          { type: "key", data: { down: false, key: { type: "qcode", data: q } } },
        ]
  })
}

export interface VmSpec {
  readonly id: string
  readonly guestOs: "linux" | "windows"
  readonly diskImage: string
  readonly qmpSocket: string
  readonly spiceSocket?: string
  readonly memoryMb?: number
  readonly cpus?: number
  readonly networkPolicy?: LaptopWorkspace.NetworkPolicy
  readonly ovmfCode?: string
  readonly tpmSocket?: string
}

/** Builds QEMU command-line arguments for Linux (`K1`) or Windows (`K2`) KVM guests with QMP, tablet input & SPICE. */
export const buildQemuArgs = (spec: VmSpec): ReadonlyArray<string> => {
  const mem = Math.max(1024, spec.memoryMb ?? (spec.guestOs === "windows" ? 6144 : 4096))
  const cpus = Math.max(1, spec.cpus ?? 2)
  const netArgs =
    spec.networkPolicy === "none"
      ? ["-nic", "none"]
      : ["-netdev", "user,id=net0", "-device", "virtio-net-pci,netdev=net0"]
  const spiceArgs = spec.spiceSocket
    ? ["-spice", `unix=on,addr=${spec.spiceSocket},disable-ticketing=on`, "-vga", "qxl"]
    // std is compiled into every QEMU; virtio-vga is a separate package on several distributions.
    : ["-display", "none", "-vga", "std"]
  const winArgs =
    spec.guestOs === "windows"
      ? [
          ...(spec.ovmfCode ? ["-drive", `if=pflash,format=raw,readonly=on,file=${spec.ovmfCode}`] : []),
          ...(spec.tpmSocket ? ["-chardev", `socket,id=chrtpm,path=${spec.tpmSocket}`, "-tpmdev", "emulator,id=tpm0,chardev=chrtpm", "-device", "tpm-tis,tpmdev=tpm0"] : []),
          "-device",
          "virtio-serial-pci",
          "-chardev",
          "socket,path=/tmp/qga.sock,server=on,wait=off,id=qga0",
          "-device",
          "virtserialport,chardev=qga0,name=org.qemu.guest_agent.0",
        ]
      : []

  return [
    "-name",
    spec.id,
    "-enable-kvm",
    "-cpu",
    "host",
    "-smp",
    String(cpus),
    "-m",
    String(mem),
    "-drive",
    `file=${spec.diskImage},format=qcow2,if=virtio`,
    "-usb",
    "-device",
    "usb-tablet",
    "-qmp",
    `unix:${spec.qmpSocket},server=on,wait=off`,
    ...netArgs,
    ...spiceArgs,
    ...winArgs,
  ]
}

/** Generates a reproducible guest image preparation script (`K1` / `K2`). */
export const buildGuestImageScript = (options: {
  readonly guestOs: "linux" | "windows"
  readonly outputImage: string
  readonly sizeGb?: number
}): string => {
  const sizeGb = options.sizeGb ?? (options.guestOs === "windows" ? 40 : 20)
  const image = `'${options.outputImage.replace(/'/g, `'\\''`)}'`
  return [
    "#!/usr/bin/env bash",
    "set -euo pipefail",
    `# OpenCode Laptop VM Guest Image Builder (${options.guestOs}, ${sizeGb}G qcow2)`,
    ...(options.guestOs === "windows"
      ? ["# NOTE: Windows guest requires your own valid Windows license ISO. Some DRM/anti-cheat apps refuse VMs."]
      : []),
    `qemu-img create -f qcow2 ${image} ${sizeGb}G`,
    `echo "Created ${options.guestOs} qcow2 image (${sizeGb}G)": ${image}`,
    "",
  ].join("\n")
}

// ---- Windows UI Automation tree parser (`K2`) ------------------------------------------------------------------------

interface RawUiaNode {
  readonly role: string
  readonly name: string
  readonly automationId?: string
  readonly secret?: boolean
  readonly children?: ReadonlyArray<RawUiaNode>
}

const decodeUnknownJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown))

const parseRawUiaNodes = (value: unknown): ReadonlyArray<RawUiaNode> => {
  if (!Array.isArray(value)) return []
  return value.flatMap((item): ReadonlyArray<RawUiaNode> => {
    if (typeof item !== "object" || item === null) return []
    const rec = item as Record<string, unknown>
    if (typeof rec.role !== "string" || typeof rec.name !== "string") return []
    return [
      {
        role: rec.role,
        name: rec.name,
        ...(typeof rec.automationId === "string" ? { automationId: rec.automationId } : {}),
        ...(typeof rec.secret === "boolean" ? { secret: rec.secret } : {}),
        children: parseRawUiaNodes(rec.children),
      },
    ]
  })
}

/** Converts Windows UI Automation JSON output into the standard `LaptopAtspi.Node[]` tree (`K2`). */
export const parseUiAutomationTree = (jsonText: string): ReadonlyArray<LaptopAtspi.Node> => {
  const decoded = decodeUnknownJson(jsonText.trim())
  if (Option.isNone(decoded)) return []
  const raw = parseRawUiaNodes(decoded.value)
  const convert = (nodes: ReadonlyArray<RawUiaNode>, prefix: ReadonlyArray<number>): ReadonlyArray<LaptopAtspi.Node> =>
    nodes.map((node, index) => {
      const nodePath = [...prefix, index]
      return {
        role: node.role,
        name: node.name,
        path: nodePath,
        ...(node.secret ? { secret: true } : {}),
        children: convert(node.children ?? [], nodePath),
      }
    })
  return convert(raw, [])
}

/**
 * Connects to a live QEMU QMP Unix socket and wraps it as a full `LaptopWorkspace.Workspace` backend (`K1`, `K2`).
 * Supports QMP out-of-band input, PNG `screendump`, instant `savevm`/`loadvm` snapshots, and optional Windows UIA trees.
 */
export const createVmWorkspace = (options: {
  readonly id?: string
  readonly guestOs?: "linux" | "windows"
  readonly qmpSocket: string
  readonly geometry?: LaptopWorkspace.Geometry
  readonly profile?: LaptopWorkspace.AccessProfile
  readonly networkPolicy?: LaptopWorkspace.NetworkPolicy
  readonly readGuestTree?: (app?: string, depth?: number) => Effect.Effect<ReadonlyArray<LaptopAtspi.Node>, LaptopVision.VisionError>
}): Effect.Effect<LaptopWorkspace.Workspace, LaptopVision.VisionError, Scope.Scope> =>
  Effect.gen(function* () {
    const id = options.id ?? `vm_${crypto.randomBytes(4).toString("hex")}`
    const guestOs = options.guestOs ?? "linux"
    const geometry: LaptopWorkspace.Geometry = options.geometry ?? { width: 1280, height: 800, scale: 1 }
    const qmp = yield* connectQmp(options.qmpSocket)
    const stateDir = yield* Effect.acquireRelease(
      Effect.sync(() => {
        const dir = mkdtempSync(path.join(os.tmpdir(), `opencode-vm-${id}-`))
        mkdirSync(path.join(dir, "files"), { recursive: true })
        mkdirSync(path.join(dir, "snapshots"), { recursive: true })
        mkdirSync(path.join(dir, "browser-profile"), { recursive: true })
        return dir
      }),
      (dir) => Effect.sync(() => rmSync(dir, { recursive: true, force: true })),
    )

    let alive = true
    const snapshots = new Map<string, LaptopWorkspace.SnapshotRecord>()
    const manifest: LaptopWorkspace.Manifest = {
      workspaceId: id,
      backend: "vm",
      inputDrivers: ["qmp"],
      captureMethods: ["qmp-screendump"],
      apps: guestOs === "windows" ? ["windows-uia"] : ["linux-guest"],
      profile: options.profile ?? "workspace",
      networkPolicy: options.networkPolicy ?? "none",
      limits: {},
      geometry,
      supportsSnapshots: true,
    }

    const workspace: LaptopWorkspace.Workspace = {
      id,
      backend: "vm",
      manifest,
      env: { OPENCODE_VM_ID: id, OPENCODE_VM_OS: guestOs, OPENCODE_QMP_SOCKET: options.qmpSocket },
      stateDir,
      filesDir: path.join(stateDir, "files"),
      browserProfileDir: path.join(stateDir, "browser-profile"),
      snapshot: (label) =>
        Effect.gen(function* () {
          const snapId = `snap_${Date.now().toString(36)}_${snapshots.size + 1}`
          yield* qmp.execute("human-monitor-command", { "command-line": `savevm ${snapId}` })
          const record: LaptopWorkspace.SnapshotRecord = {
            id: snapId,
            ...(label ? { label } : {}),
            createdAt: new Date().toISOString(),
            path: `qmp://savevm/${snapId}`,
          }
          snapshots.set(snapId, record)
          return record
        }),
      revert: (snapId) =>
        Effect.gen(function* () {
          if (!snapshots.has(snapId)) return yield* fail(`Unknown VM snapshot "${snapId}"`)
          yield* qmp.execute("human-monitor-command", { "command-line": `loadvm ${snapId}` })
        }),
      input: (action) =>
        Effect.gen(function* () {
          const boundsError = LaptopInput.validateBounds(action, geometry)
          if (boundsError) return yield* fail(boundsError)
          const untypable = action.kind === "type" ? [...action.text].find((ch) => !/^[\x20-\x7e\n\t]$/.test(ch)) : undefined
          if (untypable) return yield* fail(`"${untypable}" has no key on the guest's US keyboard; paste it or write it to a file instead`)
          const events = actionToQmpEvents(action, geometry)
          yield* qmp.execute("input-send-event", { events })
          return "qmp"
        }),
      capture: (file) =>
        qmp.execute("screendump", { filename: file, format: "png" }).pipe(Effect.as(file)),
      observeTree: (app, depth) =>
        options.readGuestTree ? options.readGuestTree(app, depth) : Effect.succeed([]),
      launch: () => Effect.succeed(0),
      exchangeFile: (_direction, source) => Effect.succeed(source),
      status: () =>
        Effect.succeed({
          id,
          backend: "vm",
          alive,
          pid: 0,
          size: `${geometry.width}x${geometry.height}`,
          scale: geometry.scale,
          apps: 0,
          env: { OPENCODE_VM_ID: id, OPENCODE_VM_OS: guestOs },
          manifest,
        }),
      destroy: () =>
        Effect.gen(function* () {
          alive = false
          yield* qmp.execute("quit").pipe(Effect.ignore)
          yield* qmp.close()
        }),
    }
    return workspace
  })
