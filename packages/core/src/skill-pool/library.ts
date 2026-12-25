export * as SkillLibrary from "./library.js"

import { Effect } from "effect"
import path from "path"
import { SkillFile } from "../config/plugin/skill-file.js"
import { OrchestrationRouter } from "../orchestration/router.js"
import type { SkillPool } from "./pool.js"

/**
 * Skills the pool holds and no conversation lists: far more than a model should choose among at every request. They are looked
 * through only for work that no installed skill covers.
 */
export interface Held {
  readonly id: string
  readonly description: string
  readonly file: string
}

const parsed = new Map<string, Held | undefined>()

/** The newest copy of every library skill that says what it is for and has no namesake among the installed ones. */
export const held = (pool: SkillPool.Interface, installed: ReadonlyArray<string>): Effect.Effect<ReadonlyArray<Held>> =>
  Effect.gen(function* () {
    const rows = (yield* pool.list("library")).filter((row) => !installed.includes(row.name)).toSorted((a, b) => b.imported_at - a.imported_at)
    const newest = rows.filter((row, index) => rows.findIndex((other) => other.name === row.name) === index)
    const read = yield* Effect.forEach(
      newest,
      (row) =>
        Effect.promise(async () => {
          if (parsed.has(row.hash)) return parsed.get(row.hash)
          const folder = pool.directory(row.name, row.hash)
          const file = path.join(folder, "SKILL.md")
          const text = await Bun.file(file).text().catch(() => "")
          const skill = text === "" ? undefined : SkillFile.parse(folder, file, text)
          const description = skill?._tag === "Parsed" ? (skill.skill.description ?? "").replace(/\s+/g, " ").trim() : ""
          const found = description === "" ? undefined : { id: row.name, description, file }
          parsed.set(row.hash, found)
          return found
        }),
      { concurrency: 16 },
    )
    return read.filter((item) => item !== undefined)
  })

/** Those that share a word with the request, in the words of the router (it knows close ones): the rest is not worth its tokens. */
export const near = <S extends Pick<Held, "id" | "description">>(request: string, skills: ReadonlyArray<S>) => {
  const asked = new Set(OrchestrationRouter.tokens(request))
  return skills.filter((skill) => OrchestrationRouter.tokens(`${skill.id} ${skill.description}`).some((word) => asked.has(word)))
}

export const offer = (skill: Held) =>
  `No listed skill covers this work, but the skill library on this computer does: \`${skill.id}\` (${skill.description}). Before you start, read ${skill.file} in full with the read tool and work by it; files it names are beside it. If on reading it does not fit, say so in a few words and go on without it.`
