import { plugin, type OnLoadCallback } from "bun"
import { createRequire } from "node:module"
import { mkdir, rename } from "node:fs/promises"
import path from "node:path"

/**
 * Running from source compiled every TSX file with Babel at each start, about four seconds. This keeps the compiled text of a file
 * until the file changes, and loads Babel only for one that did. The cache is inside the repository because the harness firewall
 * closes that to a task: code that OpenCode runs must not be writable from a task's shell.
 */
const cache = path.join(import.meta.dir, "../../node_modules/.cache/solid-jsx")
const compiler = createRequire(import.meta.url).resolve("@opentui/solid/bun-plugin")
const source = (file: string) => file.replace(/[?#].*$/, "")

// The state the original preload keeps: later calls configure it instead of registering a second compiler.
const key = Symbol.for("opentui.solid.transform")
const shared = globalThis as { [key]?: { installed: boolean; runtime?: { moduleName?: string; resolvePath?: unknown } } }
const state = (shared[key] ??= { installed: false })

let original: Promise<OnLoadCallback> | undefined
const compile = () =>
  (original ??= import("@opentui/solid/bun-plugin").then((module) => {
    const handlers: OnLoadCallback[] = []
    module.createSolidTransformPlugin().setup({ onLoad: (_: unknown, run: OnLoadCallback) => handlers.push(run) } as never)
    return handlers.at(-1)!
  }))

if (!state.installed) {
  state.installed = true
  plugin({
    name: "solid-cached",
    setup(build) {
      const browser = (filter: RegExp, name: string) =>
        build.onLoad({ filter }, async (args) => ({
          contents: await Bun.file(source(args.path).replace("server.js", name)).text(),
          loader: "js",
        }))
      browser(/[/\\]node_modules[/\\]solid-js[/\\]dist[/\\]server\.js(?:[?#].*)?$/, "solid.js")
      browser(/[/\\]node_modules[/\\]solid-js[/\\]store[/\\]dist[/\\]server\.js(?:[?#].*)?$/, "store.js")
      build.onLoad({ filter: /\.[cm]?[jt]sx(?:[?#].*)?$/ }, async (args) => {
        // How a plugin's file is compiled also depends on a function given at run time, so it is not kept.
        if (state.runtime?.resolvePath) return (await compile())(args)
        const file = source(args.path)
        const module = state.runtime?.moduleName ?? ""
        const kept = path.join(cache, `${Bun.hash(`${file}\0${module}`).toString(36)}.js`)
        const stamp = `//${new Bun.CryptoHasher("sha256").update(`${compiler}\0`).update(await Bun.file(file).bytes()).digest("hex")}\n`
        const before = await Bun.file(kept).text().catch(() => "")
        if (before.startsWith(stamp)) return { contents: before, loader: "js" }
        const result = await (await compile())(args)
        if (result && "contents" in result && typeof result.contents === "string") {
          const staged = `${kept}.${process.pid}`
          await mkdir(cache, { recursive: true })
            .then(() => Bun.write(staged, stamp + result.contents))
            .then(() => rename(staged, kept))
            .catch(() => undefined)
        }
        return result
      })
    },
  })
}
