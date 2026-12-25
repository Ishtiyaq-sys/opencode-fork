// Lists what the harness contains from its source and import graph, not from its documents.
//   bun scripts/harness-inventory.ts [out.md]
// A caller count of zero means "look here", not "dead": names built at run time are not seen.
import { Glob } from "bun"
import { existsSync } from "fs"
import path from "path"

const root = path.resolve(import.meta.dir, "..")
const areas = ["schema", "protocol", "core", "server", "cli", "tui", "app", "client", "plugin", "ai", "codemode", "sdk", "util", "session-ui", "ui", "desktop", "plugin-browser", "gui-plugins"]
const files = new Map<string, string>()
for (const area of areas)
  for await (const file of new Glob(`packages/${area}/src/**/*.{ts,tsx}`).scan({ cwd: root }))
    if (!/\.(test|stories)\.|\.d\.ts$|\/generated\//.test(file)) files.set(file, await Bun.file(path.join(root, file)).text())
for await (const file of new Glob("scripts/*.ts").scan({ cwd: root })) files.set(file, await Bun.file(path.join(root, file)).text())

// ---- import graph (values only: the transpiler drops type imports)
const transpiler = { ts: new Bun.Transpiler({ loader: "ts" }), tsx: new Bun.Transpiler({ loader: "tsx" }) }
const resolve = (from: string, spec: string): string | undefined => {
  if (spec.startsWith("#")) {
    // package.json "imports" pick a file by runtime; the released binary runs on Bun.
    const area = from.split("/")[1]!
    const target = conditional(manifest(area).imports?.[spec])
    return target && resolve(`packages/${area}/package.json`, target.replace(/\.tsx?$/, ""))
  }
  if (spec.startsWith(".")) {
    const base = path.posix.join(path.posix.dirname(from), spec).replace(/\.jsx?$/, "")
    return [`${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`, base].find((file) => files.has(file))
  }
  const area = spec.match(/^@opencode\/([^/]+)(?:\/(.*))?$/)
  if (!area) return
  const base = `packages/${area[1]}/src/${area[2] ?? "index"}`
  return [`${base}.ts`, `${base}.tsx`, `${base}/index.ts`].find((file) => files.has(file)) ?? exported(area[1]!, area[2])
}
const conditional = (value: any): string | undefined => (typeof value === "string" ? value : value && conditional(value.bun ?? value.import ?? value.default))
const manifest = (area: string) => {
  const file = path.join(root, "packages", area, "package.json")
  return existsSync(file) ? require(file) : {}
}
const exported = (area: string, sub?: string) => {
  const entries = manifest(area).exports ?? {}
  const target = JSON.stringify(entries[sub ? `./${sub}` : "."] ?? "").match(/\.\/(src\/[^"]+\.tsx?)/)?.[1]
  return target && files.has(`packages/${area}/${target}`) ? `packages/${area}/${target}` : undefined
}
const edges = new Map<string, Set<string>>()
for (const [file, text] of files) {
  const found = new Set<string>()
  const specs = (() => {
    try {
      return transpiler[file.endsWith("x") ? "tsx" : "ts"].scanImports(text).map((item) => item.path)
    } catch {
      return [...text.matchAll(/(?:from|import)\s*\(?\s*["']([^"']+)["']/g)].map((match) => match[1]!)
    }
  })()
  // Workers and embedded files are named by URL or path, not imported.
  for (const match of text.matchAll(/new URL\(\s*["']([^"']+)["']/g)) specs.push(match[1]!)
  for (const spec of specs) {
    const target = resolve(file, spec)
    if (target && target !== file) found.add(target)
  }
  edges.set(file, found)
}
const reach = (starts: string[]) => {
  const seen = new Set(starts.filter((file) => files.has(file)))
  for (const file of seen) for (const next of edges.get(file) ?? []) seen.add(next)
  return seen
}
const product = reach(["packages/cli/src/index.ts"])
const others = reach([...files.keys()].filter((file) => file.startsWith("scripts/") || /packages\/(app|desktop|sdk|plugin|client)\/src\//.test(file)))

const code = new Map([...files].map(([file, text]) => [file, text.replace(/^\s*\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, "")]))
const users = (test: RegExp, skip: (file: string) => boolean = () => false, only: (file: string) => boolean = () => true) =>
  [...code].filter(([file, text]) => only(file) && !skip(file) && test.test(text)).map(([file]) => file)
const short = (list: string[], max = 3) => list.slice(0, max).map((file) => `\`${file.replace("packages/", "")}\``).join(", ") + (list.length > max ? ` +${list.length - max}` : "")
const out: string[] = ["# Harness inventory (generated)", "", "Written by `bun scripts/harness-inventory.ts`. Do not edit by hand. A zero means nothing was found by name, which needs a look; it is not proof of dead code.", ""]
const table = (head: string[], rows: (string | number)[][]) =>
  out.push(`| ${head.join(" | ")} |`, `|${head.map(() => " --- |").join("")}`, ...rows.map((row) => `| ${row.map((cell) => String(cell).replaceAll("|", "\\|").replaceAll("\n", " ")).join(" | ")} |`), "")

// ---- modules
const count = (list: Iterable<string>, area: string) => [...list].filter((file) => file.startsWith(`packages/${area}/`)).length
out.push("## Packages", "")
table(["Package", "Modules", "Reached from the `opencode` binary"], areas.map((area) => [area, count(files.keys(), area), count(product, area)]))
const orphans = [...files.keys()].filter((file) => /packages\/(core|server|cli|tui)\/src/.test(file) && !product.has(file)).toSorted()
out.push("## Core, server, CLI and terminal modules the binary does not import", "")
table(["Module", "Reached another way", "Imported by"], orphans.map((file) => [`\`${file.replace("packages/", "")}\``, others.has(file) ? "script, app, desktop or SDK" : "no", short([...edges].filter(([, to]) => to.has(file)).map(([from]) => from)) || "nothing"]))

// ---- endpoints
const { OpenApi } = await import(Bun.resolveSync("effect/http-api", path.join(root, "packages/protocol/src")))
const { ClientApi } = await import("../packages/protocol/src/client.js")
const operations = Object.entries<any>(OpenApi.fromApi(ClientApi).paths).flatMap(([route, item]) =>
  Object.entries<any>(item).flatMap(([method, operation]) => (operation?.operationId ? [{ route, method: method.toUpperCase(), id: operation.operationId as string }] : [])),
)
// Callers often keep the group in a variable, so a file counts when it names the group and calls the method.
const words = new Map([...code].map(([file, text]) => [file, new Set([...text.matchAll(/\.(\w+)/g)].map((match) => match[1]!))]))
const clients = [/^packages\/tui\//, /^packages\/cli\//, /^packages\/(app|desktop|session-ui|client|sdk|plugin-browser|gui-plugins)\/|^scripts\//].map((area) =>
  [...code].filter(([file, text]) => area.test(file) && /client|api|sdk|fetch/i.test(text)),
)
out.push(`## HTTP endpoints (${operations.length})`, "")
table(["Endpoint", "Route", "Terminal callers", "CLI callers", "Other clients"], operations.map(({ id, method, route }) => {
  const parts = id.split(".").filter((part) => part !== "experimental").map((part) => part.replace(/\W/g, ""))
  const call = new RegExp(`\\.${parts.at(-1)}\\b\\s*(?:\\(|\\)|,|\\}|$)`, "m")
  const direct = new RegExp(route.replace(/[.*+?^$()|[\]\\]/g, "\\$&").replace(/\{[^}]+\}/g, "[^\"'`\\s]+"))
  const fixed = route.split("{")[0]!.replace(/\*$/, "")
  const at = (list: (typeof clients)[number]) =>
    list.filter(([file, text]) => (parts.every((part) => words.get(file)!.has(part)) && call.test(text)) || (text.includes(fixed) && direct.test(text))).length
  return [`\`${id}\``, `${method} ${route}`, ...clients.map(at)]
}))

// ---- tables
const tables = [...files].flatMap(([file, text]) => [...text.matchAll(/export const (\w+) = sqliteTable\(\s*["'](\w+)["']/g)].map((match) => ({ file, symbol: match[1]!, name: match[2]! })))
const verb = (kind: string, symbol: string) => new RegExp(`${kind}\\(\\s*${symbol}\\b`)
const sql = (words: string, name: string) => new RegExp(`(?:${words})\\s+[\`"$\\{]*${name}\\b`, "i")
const skip = (file: string) => file.includes("/database/")
out.push(`## Tables (${tables.length} declared)`, "")
table(["Table", "Declared in", "Writers", "Readers"], tables.toSorted((a, b) => a.name.localeCompare(b.name)).map((item) => [
  `\`${item.name}\``,
  `\`${item.file.replace("packages/", "")}\``,
  short([...new Set([...users(verb("(?:insert|update)", item.symbol), skip), ...users(sql("insert into|insert or \\w+ into|update", item.name), skip)])]) || "**none**",
  short([...new Set([...users(verb("(?:from|[jJ]oin|\\$count)", item.symbol), skip), ...users(sql("from|join", item.name), skip)])]) || "**none**",
]))

// ---- events
const events = [...files].filter(([file]) => /packages\/schema\/src\//.test(file)).flatMap(([file, text]) => [...text.matchAll(/export const (\w+)[^=]*= (?:Event\.)?(ephemeral|durable|define)\w*\(\s*\{\s*(?:\.\.\.\w+,\s*)?type: ["']([\w.-]+)["']/g)].map((match) => ({ file, symbol: match[1]!, kind: match[2]!, type: match[3]! })))
out.push(`## Events (${events.length})`, "")
table(["Event", "Kind", "Publishers", "Consumers"], events.toSorted((a, b) => a.type.localeCompare(b.type)).map((item) => {
  const namespace = path.basename(item.file, ".ts").split("-").map((part) => part[0]!.toUpperCase() + part.slice(1)).join("")
  const own = (file: string) => file.startsWith("packages/schema/")
  const names = new RegExp(`(?:publish|emit|append|record|commit)\\w*\\(\\s*(?:[\\w.]+,\\s*)?(?:[\\w.]*\\.)?${item.symbol}\\b`)
  const literal = new RegExp(`["']${item.type.replaceAll(".", "\\.")}["']`)
  const mention = new RegExp(`\\.${item.symbol}\\b`)
  const near = new RegExp(namespace.replace(/Event$/, ""), "")
  const publishers = users(names, own).filter((file) => near.test(code.get(file)!))
  const consumers = [...new Set([...users(literal, own), ...users(mention, (file) => own(file) || publishers.includes(file)).filter((file) => near.test(code.get(file)!))])]
  return [`\`${item.type}\``, item.kind, short(publishers, 2) || "?", short(consumers, 2) || "?"]
}))

// ---- flags
const { registry, optInOnly } = await import("../packages/schema/src/config/flag.js")
out.push(`## Flags (${Object.keys(registry).length})`, "")
table(["Flag", "Default", "Read by"], Object.keys(registry).map((key) => [`\`${key}\``, (optInOnly as Set<string>).has(key) ? "opt in" : "on in local builds", short(users(new RegExp(`["']${key}["']|\\.${key}\\b`), (file) => file.endsWith("config/flag.ts") || file.startsWith("packages/tui"))) || "**none**"]))

// ---- model tools
const tools = [...code].filter(([file]) => /packages\/core\/src\/|packages\/plugin-browser/.test(file)).flatMap(([file, text]) => [...text.matchAll(/(?:\.add\(\s*\{\s*(?:\/\/.*\n\s*)?name:\s*|\.add\(\s*|\btool\(\s*|name:\s*)["']([a-z][\w]*(?:[_.][\w]+)*)["'](?=[\s\S]{0,900}?\b(?:execute|input(?:Schema)?)\s*[:(])/g)].map((match) => ({ file, name: match[1]! })))
const seen = new Set<string>()
const unique = tools.filter((item) => !seen.has(`${item.file}:${item.name}`) && seen.add(`${item.file}:${item.name}`))
out.push(`## Model tools found by registration text (${unique.length})`, "")
table(["Tool", "Registered in", "In the binary"], unique.toSorted((a, b) => a.name.localeCompare(b.name)).map((item) => [`\`${item.name}\``, `\`${item.file.replace("packages/", "")}\``, product.has(item.file) ? "yes" : "**no**"]))

// ---- terminal commands
const slashes = [...code].filter(([file]) => file.startsWith("packages/tui/src")).flatMap(([file, text]) => [...text.matchAll(/slash:\s*(?:\{\s*name:\s*)?["']([\w-]+)["'](?:,\s*aliases:\s*\[([^\]]*)\])?/g)].map((match) => ({ file, name: match[1]!, aliases: (match[2] ?? "").replaceAll('"', "") })))
out.push(`## Terminal slash commands (${slashes.length})`, "")
table(["Command", "Aliases", "Defined in", "In the binary"], slashes.toSorted((a, b) => a.name.localeCompare(b.name)).map((item) => [`/${item.name}`, item.aliases, `\`${item.file.replace("packages/", "")}\``, product.has(item.file) ? "yes" : "**no**"]))

const target = process.argv[2]
if (target) await Bun.write(target, out.join("\n"))
else console.log(out.join("\n"))
