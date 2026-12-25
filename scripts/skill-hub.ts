// A small skills registry over the skill folders. Run: bun scripts/skill-hub.ts <command>
//   list                              every installed and library skill
//   search <words>                    skills whose name or description has all the words
//   install <dir|git-url[#subdir]|name> [--yes] [--accept-findings] [--index <file|url>]
//   verify <name>                     re-hash an installed skill against what was installed; exit 1 on any difference
//   update <name> <dir|git-url[#subdir]> [--yes] [--accept]   decide whether a newer copy may replace the installed one (E4)
//   remove <name> [--yes]             delete a hub-installed skill and drop it from the admission manifest
//   index [--out <file>] [--base <git-url>]   publish a catalog of the library skills (host the file anywhere)
// A catalog can be given with --index or SKILL_HUB_INDEX (a file or an https URL); search then lists its skills as [catalog],
// and install takes a catalog name. A catalog only says where a skill lives: install still reads and scans what it fetches.
// install reads the skill first (frontmatter, then the extension scan over every text file). Without --yes it only shows what
// it would copy. A blocking finding refuses --yes unless you also pass --accept-findings after reading it. A skill never
// replaces one that is already installed. Installed skills go to .opencode/skills/<name>.
import { createHash } from "crypto"
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "fs"
import os from "os"
import path from "path"
import { ExtensionManifest } from "../packages/core/src/extension-manifest.ts"
import { ExtensionScan } from "../packages/core/src/extension-scan.ts"
import { ExtensionUpdate } from "../packages/core/src/extension-update.ts"
import { SkillHub } from "../packages/core/src/skill-hub.ts"

const root = process.env.SKILL_HUB_ROOT ?? path.resolve(import.meta.dir, "..")
const installed = path.join(root, ".opencode/skills")
const library = path.join(root, ".opencode/skill-library")
const [command, ...rest] = process.argv.slice(2)

const cards = () =>
  [installed, library].flatMap((base) =>
    !existsSync(base)
      ? []
      : readdirSync(base).flatMap((entry) => {
          const file = path.join(base, entry, "SKILL.md")
          const card = existsSync(file) ? SkillHub.parse(readFileSync(file, "utf8")) : undefined
          return card ? [{ ...card, where: path.basename(base) }] : []
        }),
  )

const files = (target: string): string[] =>
  !statSync(target).isDirectory()
    ? [target]
    : readdirSync(target)
        .filter((entry) => entry !== ".git" && entry !== "node_modules")
        .flatMap((entry) => files(path.join(target, entry)))

const SOURCE = ".source.json"
const hashes = (dir: string) =>
  Object.fromEntries(files(dir).filter((file) => path.basename(file) !== SOURCE).map((file) => [path.relative(dir, file), createHash("sha256").update(readFileSync(file)).digest("hex")]).toSorted())

const flagValue = (name: string) => (rest.includes(name) ? rest[rest.indexOf(name) + 1] : undefined)
const catalog = async () => {
  const where = flagValue("--index") ?? process.env.SKILL_HUB_INDEX
  if (!where) return []
  const text = /^https:\/\//.test(where) ? await (await fetch(where, { signal: AbortSignal.timeout(15_000) })).text() : readFileSync(where, "utf8")
  return SkillHub.parseIndex(text)
}

if (command === "list" || command === "search") {
  const all = [...cards(), ...(await catalog()).map((entry) => ({ name: entry.name, description: entry.description, where: "catalog" }))]
  const hits = command === "list" ? all : SkillHub.search(all, rest.filter((arg, at) => !arg.startsWith("--") && !rest[at - 1]?.startsWith("--")).join(" ")).map((card) => all.find((item) => item.name === card.name)!)
  console.log(hits.length === 0 ? "no skills" : hits.map((card) => `${card.name} [${card.where}]  ${card.description.slice(0, 100)}`).join("\n"))
} else if (command === "index") {
  // A library skill's source is a path inside the repository the catalog is published from, behind --base when given.
  const entries = cards().map((card) => {
    const dir = path.join(card.where === path.basename(installed) ? installed : library, card.name)
    return { name: card.name, description: card.description, source: flagValue("--base") ? `${flagValue("--base")}#${path.relative(root, dir)}` : dir }
  })
  const unique = [...new Map(entries.map((entry) => [entry.name, entry])).values()]
  const text = `${JSON.stringify({ skills: unique }, null, 2)}\n`
  if (flagValue("--out")) writeFileSync(flagValue("--out")!, text)
  else console.log(text)
} else if (command === "install") {
  const wanted = rest.find((arg, at) => !arg.startsWith("--") && !rest[at - 1]?.startsWith("--")) ?? ""
  // A bare name is looked up in the catalog; anything with a path or URL shape is used as given.
  const named = /^[a-z0-9][a-z0-9-]*$/.test(wanted) && !existsSync(wanted) ? (await catalog()).find((entry) => entry.name === wanted)?.source : undefined
  if (/^[a-z0-9][a-z0-9-]*$/.test(wanted) && !existsSync(wanted) && !named) throw new Error(`${wanted} is not in the catalog (pass --index <file|url> or set SKILL_HUB_INDEX)`)
  const [source, subdir] = (named ?? wanted).split("#")
  if (!source) throw new Error("usage: install <dir|git-url[#subdir]> [--yes] [--accept-findings]")
  const remote = /^(https?:\/\/|git@|ssh:\/\/)/.test(source)
  const checkout = remote ? mkdtempSync(path.join(os.tmpdir(), "skill-hub-")) : undefined
  if (checkout && Bun.spawnSync(["git", "clone", "--depth", "1", source, checkout]).exitCode !== 0) throw new Error(`could not clone ${source}`)
  const dir = path.resolve(checkout ?? source, subdir ?? ".")
  const card = existsSync(path.join(dir, "SKILL.md")) ? SkillHub.parse(readFileSync(path.join(dir, "SKILL.md"), "utf8")) : undefined
  if (!card) throw new Error(`${dir} has no SKILL.md with a valid name and description in its frontmatter`)
  const target = path.join(installed, card.name)
  if (existsSync(target)) throw new Error(`${card.name} is already installed at ${target}; remove it first to replace it`)
  const findings = files(dir).flatMap((file) => {
    const bytes = readFileSync(file)
    return bytes.includes(0) ? [] : ExtensionScan.scan(bytes.toString("utf8")).map((finding) => ({ ...finding, file: path.relative(dir, file) }))
  })
  console.log(`Skill ${card.name}: ${card.description.slice(0, 100)}\n  would copy ${files(dir).length} file(s) to ${target}`)
  findings.forEach((finding) => console.log(`  ${finding.severity === "block" ? "BLOCK" : "warn "} ${finding.file}: ${finding.kind}: ${finding.detail}`))
  if (!rest.includes("--yes")) console.log("Nothing changed. Run again with --yes to install it.")
  else if (ExtensionScan.blocking(findings) && !rest.includes("--accept-findings")) {
    console.error("Refused: the scan found something blocking. Read it above; pass --accept-findings only if you have.")
    process.exit(3)
  } else {
    cpSync(dir, target, { recursive: true, filter: (from) => path.basename(from) !== ".git" })
    // The pin: where it came from, the exact commit when it was cloned, and a sha256 per file, so drift is detectable (E3).
    const commit = checkout ? Bun.spawnSync(["git", "-C", checkout, "rev-parse", "HEAD"]).stdout.toString().trim() : undefined
    writeFileSync(path.join(target, SOURCE), JSON.stringify({ source: named ?? wanted, commit, files: hashes(target) }, null, 1))
    console.log(`Installed${commit ? ` at commit ${commit.slice(0, 12)}` : ""}.`)
  }
} else if (command === "update") {
  const [name, wanted] = rest.filter((arg, at) => !arg.startsWith("--") && !rest[at - 1]?.startsWith("--"))
  const target = path.join(installed, name ?? "")
  const pin = name && existsSync(path.join(target, SOURCE)) ? (JSON.parse(readFileSync(path.join(target, SOURCE), "utf8")) as { source: string; files: Record<string, string> }) : undefined
  if (!pin || !wanted) {
    console.error("usage: update <name> <dir|git-url[#subdir]>; <name> must have been installed by the hub")
    process.exit(2)
  }
  const [source, subdir] = wanted.split("#")
  const remote = /^(https?:\/\/|git@|ssh:\/\/)/.test(source!)
  const checkout = remote ? mkdtempSync(path.join(os.tmpdir(), "skill-hub-")) : undefined
  if (checkout && Bun.spawnSync(["git", "clone", "--depth", "1", source!, checkout]).exitCode !== 0) throw new Error(`could not clone ${source}`)
  const dir = path.resolve(checkout ?? source!, subdir ?? ".")
  if (!existsSync(path.join(dir, "SKILL.md"))) throw new Error(`${dir} has no SKILL.md`)
  // A skill has no tools; what can widen is what it brings along: hosts it mentions, scripts it ships, binary files.
  const snapshot = (folder: string, publisher: string): ExtensionUpdate.Snapshot => {
    const all = files(folder).filter((file) => path.basename(file) !== SOURCE)
    const text = all.flatMap((file) => (readFileSync(file).includes(0) ? [] : [readFileSync(file, "utf8")])).join("\n")
    return {
      publisher,
      tools: {},
      granted: [],
      hosts: ExtensionScan.scan(text).filter((finding) => finding.kind === "unknown-host").map((finding) => finding.detail),
      env: [],
      permissions: [],
      installScripts: all.map((file) => path.relative(folder, file)).filter((file) => file.startsWith("scripts/")),
      binaries: all.filter((file) => readFileSync(file).includes(0)).map((file) => path.relative(folder, file)),
      dependencies: [],
    }
  }
  const findings = files(dir).flatMap((file) => (readFileSync(file).includes(0) ? [] : ExtensionScan.scan(readFileSync(file, "utf8"))))
  const commitTime = checkout ? Number(Bun.spawnSync(["git", "-C", checkout, "log", "-1", "--format=%ct"]).stdout.toString().trim()) * 1000 : statSync(path.join(dir, "SKILL.md")).mtimeMs
  const decision = ExtensionUpdate.decide(snapshot(target, pin.source), snapshot(dir, source!), {
    releaseAgeMs: Date.now() - commitTime,
    quarantineMs: Number(flagValue("--quarantine-days") ?? 7) * 86_400_000,
    // No vault trial is run here, so an update is never applied on its own: it always comes to a person.
    trial: { ran: false, regressed: false },
    previousKept: true,
  })
  console.log(decision.auto ? "Update may be applied automatically." : `Not automatic:\n${decision.reasons.map((reason) => `  - ${reason}`).join("\n")}`)
  findings.filter((finding) => finding.severity === "block").forEach((finding) => console.log(`  BLOCK ${finding.kind}: ${finding.detail}`))
  if (!rest.includes("--yes")) console.log("Nothing changed. Run again with --yes to apply it after reading the above.")
  else if (ExtensionScan.blocking(findings) && !rest.includes("--accept-findings")) {
    console.error("Refused: the scan found something blocking.")
    process.exit(3)
  } else if (!decision.auto && !rest.includes("--accept")) {
    console.error("Refused: this update is not automatic; pass --accept after reading the reasons.")
    process.exit(3)
  } else {
    // The previous copy is kept so the update can be undone.
    const keep = path.join(root, ".opencode/skill-versions")
    mkdirSync(keep, { recursive: true })
    renameSync(target, path.join(keep, `${name}-${Date.now()}`))
    cpSync(dir, target, { recursive: true, filter: (from) => path.basename(from) !== ".git" })
    const commit = checkout ? Bun.spawnSync(["git", "-C", checkout, "rev-parse", "HEAD"]).stdout.toString().trim() : undefined
    writeFileSync(path.join(target, SOURCE), JSON.stringify({ source: source!, commit, files: hashes(target) }, null, 1))
    console.log(`Updated ${name}; the previous copy is in ${keep}.`)
  }
} else if (command === "verify" || command === "remove") {
  const name = rest.find((arg) => !arg.startsWith("--")) ?? ""
  const dir = path.join(installed, name)
  const pin = existsSync(path.join(dir, SOURCE)) ? (JSON.parse(readFileSync(path.join(dir, SOURCE), "utf8")) as { files: Record<string, string> }) : undefined
  if (!/^[a-z0-9][a-z0-9-]*$/.test(name) || !pin) {
    console.error(`${name || "(no name)"} was not installed by the hub (no ${SOURCE}); it is not touched.`)
    process.exit(2)
  }
  if (command === "verify") {
    const now = hashes(dir)
    const drift = [
      ...Object.keys(pin.files).filter((file) => now[file] === undefined).map((file) => `missing  ${file}`),
      ...Object.keys(now).filter((file) => pin.files[file] === undefined).map((file) => `added    ${file}`),
      ...Object.keys(now).filter((file) => pin.files[file] !== undefined && pin.files[file] !== now[file]).map((file) => `changed  ${file}`),
    ]
    console.log(drift.length === 0 ? `${name}: ${Object.keys(now).length} file(s) match the install.` : drift.join("\n"))
    process.exit(drift.length === 0 ? 0 : 1)
  }
  if (!rest.includes("--yes")) console.log(`Would delete ${dir} and remove ${name} from the admission manifest. Run again with --yes.`)
  else {
    rmSync(dir, { recursive: true })
    ExtensionManifest.revoke("skill", name, "skill-hub remove")
    console.log(`Removed ${name}.`)
  }
} else {
  console.error("usage: bun scripts/skill-hub.ts <list | search <words> | install <dir|git-url[#subdir]> [--yes] | verify <name> | remove <name> [--yes]>")
  process.exit(2)
}
