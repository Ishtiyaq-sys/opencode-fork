export * as LaptopFind from "./find.js"

import type { Dirent } from "fs"
import { readdir, readFile, stat } from "fs/promises"
import os from "os"
import path from "path"
import { Effect } from "effect"
import { LaptopSecrets } from "./secrets.js"

/**
 * One walk over the person's folders that says what is there: projects with what kind they are and why, or files and folders by
 * name. An agent that does this with `ls` and `find` needs a call for every folder and wades through caches.
 */

export type ProjectKind = "frontend-only" | "full-stack" | "backend" | "other"
export interface Project {
  readonly path: string
  readonly kind: ProjectKind
  readonly why: ReadonlyArray<string>
  /** The page or script a person would open first. */
  readonly main?: string
  readonly modified: number
  /** Frontends that are folders of this larger project. */
  readonly parts: ReadonlyArray<string>
}
export interface Place {
  readonly path: string
  readonly folder: boolean
  readonly modified: number
}
export interface Walk {
  readonly folders: number
  readonly elapsedMs: number
  /** The deadline passed before every folder was seen. */
  readonly partial: boolean
}

const SKIP = new Set(["node_modules", "bower_components", "dist", "build", "out", "target", "vendor", "venv", "env", "__pycache__", "site-packages", "coverage", "snap", "Trash", "lost+found", "Steam", "Applications", "test-results"])
const DEPTH = 5
const DEADLINE_MS = 8_000

const PAGE_CONFIG = /^(?:vite|next|astro|svelte|nuxt|remix|gatsby|angular|webpack|tailwind)\.?(?:config)?\.(?:[cm]?[jt]s|json)$/i
const PAGE_PACKAGES = ["react", "react-dom", "vue", "svelte", "@angular/core", "solid-js", "preact", "astro", "next", "nuxt", "vite", "three", "gsap"]
const SERVER_PACKAGES = ["express", "fastify", "koa", "hono", "@nestjs/core", "@hapi/hapi", "mongoose", "mongodb", "pg", "mysql2", "better-sqlite3", "@prisma/client", "sequelize", "typeorm", "knex", "drizzle-orm", "socket.io", "@apollo/server", "graphql-yoga"]
const SERVER_FILES = new Set(["go.mod", "pom.xml", "build.gradle", "composer.json", "Gemfile", "mix.exs", "manage.py", "server.js", "server.ts", "server.mjs", "server.py", "app.py", "wsgi.py", "asgi.py"])
const SERVER_FOLDERS = new Set(["backend", "server", "api", "migrations", "prisma", "supabase"])
const PYTHON_FILES = new Set(["requirements.txt", "pyproject.toml", "Pipfile"])
const PYTHON_SERVER = /\b(?:flask|django|fastapi|tornado|aiohttp|starlette|sanic|sqlalchemy)\b/i
const PROJECT_FILES = new Set(["package.json", "Cargo.toml", ".git", "CMakeLists.txt", "Makefile", ...PYTHON_FILES, ...SERVER_FILES])
const NESTED_PAGES = ["public", "src", "app", "www", "static"]

const list = (dir: string): Promise<ReadonlyArray<Dirent>> => readdir(dir, { withFileTypes: true }).catch(() => [])
const text = (file: string) => readFile(file, "utf8").catch(() => "")

/** What one folder is, or undefined when it is no project. */
export const inspect = async (dir: string, entries?: ReadonlyArray<Dirent>, nested = true): Promise<Project | undefined> => {
  const items = entries ?? (await list(dir))
  const files = new Set(items.filter((item) => !item.isDirectory()).map((item) => item.name))
  const folders = items.filter((item) => item.isDirectory() && !item.name.startsWith(".") && !SKIP.has(item.name)).map((item) => item.name)
  const names = new Set([...files, ...items.filter((item) => item.isDirectory()).map((item) => item.name)])
  const page = files.has("index.html") ? "index.html" : undefined
  if (!page && ![...names].some((name) => PROJECT_FILES.has(name) || PAGE_CONFIG.test(name))) return undefined

  const manifest = files.has("package.json") ? await text(path.join(dir, "package.json")) : ""
  const depends = (name: string) => manifest.includes(`"${name}":`)
  const pagePackages = PAGE_PACKAGES.filter(depends)
  const serverPackages = SERVER_PACKAGES.filter(depends)
  const configs = [...files].filter((name) => PAGE_CONFIG.test(name))
  const deeper = page ? undefined : (await Promise.all(NESTED_PAGES.filter((name) => folders.includes(name)).map(async (name) => ((await stat(path.join(dir, name, "index.html")).catch(() => undefined))?.isFile() ? `${name}/index.html` : undefined)))).find((found) => found !== undefined)
  const python = (await Promise.all([...PYTHON_FILES].filter((name) => files.has(name)).map((name) => text(path.join(dir, name))))).join("\n")
  const routes = (await Promise.all(["app/api", "pages/api", "src/app/api", "src/pages/api"].map(async (name) => ((await stat(path.join(dir, name)).catch(() => undefined))?.isDirectory() ? `${name}/` : undefined)))).filter((name) => name !== undefined)
  const parts = nested
    ? (
        await Promise.all(
          folders.map(async (name) => {
            const inner = await inspect(path.join(dir, name), undefined, false)
            return inner?.kind === "frontend-only" ? path.join(dir, name) : undefined
          }),
        )
      ).filter((name) => name !== undefined)
    : []

  const front = [...(page ? [page] : []), ...(deeper ? [deeper] : []), ...configs, ...(pagePackages.length > 0 ? [`package.json uses ${pagePackages.join(", ")}`] : [])]
  const server = [
    ...[...files].filter((name) => SERVER_FILES.has(name)),
    ...folders.filter((name) => SERVER_FOLDERS.has(name)).map((name) => `${name}/`),
    ...routes,
    ...(serverPackages.length > 0 ? [`package.json uses ${serverPackages.join(", ")}`] : []),
    ...(PYTHON_SERVER.test(python) ? [`Python web server (${PYTHON_SERVER.exec(python)![0].toLowerCase()})`] : []),
  ]
  const frontend = front.length > 0 || (server.length > 0 && parts.length > 0)
  const kind: ProjectKind = frontend ? (server.length > 0 ? "full-stack" : "frontend-only") : server.length > 0 ? "backend" : "other"
  const main = page ?? deeper
  const times = await Promise.all([dir, ...items.filter((item) => !item.name.startsWith(".") && item.name !== "node_modules").map((item) => path.join(dir, item.name))].map((file) => stat(file).then((info) => info.mtimeMs, () => 0)))
  return {
    path: dir,
    kind,
    why: kind === "frontend-only" ? [...front, "no server code found"] : kind === "other" ? [[...names].find((name) => PROJECT_FILES.has(name)) ?? "project files"] : [...front, ...server],
    ...(main ? { main: path.join(dir, main) } : {}),
    modified: Math.max(...times),
    parts: kind === "frontend-only" ? [] : parts,
  }
}

const walk = async (root: string, visit: (dir: string, entries: ReadonlyArray<Dirent>) => Promise<boolean>, signal: AbortSignal): Promise<Walk> => {
  const started = performance.now()
  const late = () => signal.aborted || performance.now() - started > DEADLINE_MS
  let folders = 0
  let level = [root]
  for (let depth = 0; depth <= DEPTH && level.length > 0 && !late(); depth++) {
    const next: Array<string> = []
    // In batches, so a wide level cannot open thousands of folders at once.
    for (let at = 0; at < level.length && !late(); at += 64) {
      const found = await Promise.all(
        level.slice(at, at + 64).map(async (dir) => {
          const entries = await list(dir)
          folders++
          if (!(await visit(dir, entries))) return []
          return entries.filter((item) => item.isDirectory() && !item.name.startsWith(".") && !SKIP.has(item.name)).map((item) => path.join(dir, item.name)).filter((item) => !LaptopSecrets.isCredentialPath(item))
        }),
      )
      next.push(...found.flat())
    }
    level = next
  }
  return { folders, elapsedMs: Math.round(performance.now() - started), partial: late() }
}

/** Words of a request that say what kind of thing is wanted, not what it is called. */
const FILLER = new Set(["a", "an", "the", "my", "me", "for", "of", "in", "on", "and", "to", "with", "from", "that", "which", "is", "i", "it", "only", "folder", "folders", "directory", "file", "files", "project", "projects", "website", "websites", "site", "web", "page", "app", "frontend", "front", "end", "backend", "fullstack", "full", "stack", "open", "find", "show", "downloaded", "made", "saved", "built", "named", "called", "latest", "last", "recent", "new"])
const TYPES: ReadonlyArray<readonly [RegExp, ReadonlyArray<string>]> = [
  [/^(?:presentations?|slides?|decks?|powerpoints?)$/, ["pptx", "ppt", "odp", "key"]],
  [/^(?:spreadsheets?|excels?|sheets?)$/, ["xlsx", "xls", "ods", "csv"]],
  [/^(?:word|docs?|documents?)$/, ["docx", "doc", "odt", "pdf", "md", "txt"]],
  [/^(?:photos?|pictures?|images?|screenshots?)$/, ["png", "jpg", "jpeg", "webp", "heic", "gif"]],
  [/^(?:videos?|movies?|recordings?)$/, ["mp4", "mkv", "webm", "mov"]],
  [/^(?:songs?|music|audio)$/, ["mp3", "flac", "ogg", "wav", "m4a"]],
]
const wordsOf = (query: string) => {
  const all = query.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 0)
  const types = all.flatMap((word) => TYPES.filter(([pattern]) => pattern.test(word)).flatMap(([, extensions]) => extensions))
  return { types: new Set(types), words: all.filter((word) => !FILLER.has(word) && !TYPES.some(([pattern]) => pattern.test(word))) }
}
/** A word at the start of one in the name counts more than one inside it: "care" is in "healthcare" by chance. */
const hits = (name: string, words: ReadonlyArray<string>) => {
  const apart = name.replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2").toLowerCase().split(/[^\p{L}\p{N}]+/u)
  return words.reduce((sum, word) => sum + (apart.some((part) => part.startsWith(word)) ? 2 : name.toLowerCase().includes(word) ? 1 : 0), 0)
}

export interface Search {
  readonly query?: string
  readonly kind?: ProjectKind
  /** Where to look; the home folder when absent. */
  readonly within?: string
}

const run = <A>(work: (signal: AbortSignal) => Promise<A>) => Effect.promise(work)

/** Projects, those whose name fits the query best first, then the most recently changed. Without any name that fits, all of them. */
export const projects = (search: Search = {}): Effect.Effect<Walk & { readonly found: ReadonlyArray<Project>; readonly named: boolean }> =>
  run(async (signal) => {
    const root = path.resolve(search.within ?? os.homedir())
    const { words } = wordsOf(search.query ?? "")
    const all: Array<Project> = []
    const seen = await walk(
      root,
      async (dir, entries) => {
        // The home folder may hold a stray index.html; it is no project.
        const project = dir === os.homedir() ? undefined : await inspect(dir, entries)
        if (project) all.push(project)
        return !project
      },
      signal,
    )
    const fitting = all.filter((project) => search.kind === undefined || project.kind === search.kind || (search.kind === "frontend-only" && project.parts.length > 0))
    const scored = fitting.map((project) => ({ project, score: hits(path.relative(root, project.path) || path.basename(project.path), words) }))
    const best = Math.max(0, ...scored.map((item) => item.score))
    const named = best > 0
    const found = scored
      .filter((item) => item.score === best)
      // A frontend inside a larger project comes after the projects that are nothing else.
      .toSorted((a, b) => Number(a.project.kind !== search.kind) - Number(b.project.kind !== search.kind) || b.project.modified - a.project.modified)
      .map((item) => item.project)
    return { ...seen, found, named }
  })

/** Files and folders by name and type, best match first, then the most recently changed. */
export const places = (search: Search & { readonly folders?: boolean }): Effect.Effect<Walk & { readonly found: ReadonlyArray<Place> }> =>
  run(async (signal) => {
    const root = path.resolve(search.within ?? os.homedir())
    const { words, types } = wordsOf(search.query ?? "")
    const all: Array<{ readonly file: string; readonly folder: boolean; readonly score: number }> = []
    const seen = await walk(
      root,
      async (dir, entries) => {
        entries.forEach((item) => {
          const folder = item.isDirectory()
          if (item.name.startsWith(".") || (search.folders === true && !folder) || (folder && SKIP.has(item.name))) return
          const extension = path.extname(item.name).slice(1).toLowerCase()
          if (types.size > 0 && (folder || !types.has(extension))) return
          const score = hits(item.name, words)
          if (words.length > 0 && score === 0) return
          all.push({ file: path.join(dir, item.name), folder, score })
        })
        return true
      },
      signal,
    )
    const best = Math.max(0, ...all.map((item) => item.score))
    const found = await Promise.all(
      all
        .filter((item) => item.score === best && !LaptopSecrets.isCredentialPath(item.file))
        .map(async (item): Promise<Place> => ({ path: item.file, folder: item.folder, modified: (await stat(item.file).catch(() => undefined))?.mtimeMs ?? 0 })),
    )
    return { ...seen, found: found.toSorted((a, b) => b.modified - a.modified) }
  })

const day = (at: number) => new Date(at).toISOString().slice(0, 10)
const looked = (seen: Walk) => `${seen.folders} folders looked at in ${seen.elapsedMs} ms${seen.partial ? "; time ran out before the rest, so give `within` to look in one place" : ""}`

export const describeProject = (project: Project) =>
  `${project.path}: ${project.kind} (${project.why.join("; ")}), changed ${day(project.modified)}${project.main ? `, page ${path.relative(project.path, project.main)}` : ""}${project.parts.length > 0 ? `; its frontend alone: ${project.parts.join(", ")}` : ""}`

const counted = (found: ReadonlyArray<Project>, search: Search) => {
  const inside = search.kind === undefined ? 0 : found.filter((project) => project.kind !== search.kind).length
  return `${found.length - inside} ${search.kind ?? ""} found`.replace("  ", " ") + (inside > 0 ? ` and ${inside} larger projects that hold one` : "")
}

export const describeProjects = (result: Walk & { readonly found: ReadonlyArray<Project>; readonly named: boolean }, search: Search) =>
  result.found.length === 0
    ? `No ${search.kind ?? ""} project found. ${looked(result)}.`
    : [
        `${counted(result.found, search)}, ${result.named ? "best name match" : search.query ? "none by that name, so all of the kind, last changed first" : "last changed first"}. ${looked(result)}.`,
        ...result.found.map((project, index) => `${index + 1}. ${describeProject(project)}`),
      ].join("\n")

const SHOWN = 40
export const describePlaces = (result: Walk & { readonly found: ReadonlyArray<Place> }) =>
  result.found.length === 0
    ? `Nothing by that name. ${looked(result)}.`
    : [
        `${result.found.length} found, last changed first. ${looked(result)}.`,
        ...result.found.slice(0, SHOWN).map((place, index) => `${index + 1}. ${place.path}${place.folder ? "/" : ""}, changed ${day(place.modified)}`),
        ...(result.found.length > SHOWN ? [`${result.found.length - SHOWN} more; add a word of the name or give \`within\`.`] : []),
      ].join("\n")
