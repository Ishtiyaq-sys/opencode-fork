export * as OrchestrationTasks from "./tasks.js"

import { Effect, Option, Schema } from "effect"
import { Orchestration } from "@opencode/schema/orchestration"

export class ParseError extends Schema.TaggedError<ParseError>()("OrchestrationTasks.ParseError", {
  line: Schema.Int,
  message: Schema.String,
}) {}

export interface Task {
  readonly taskID: string
  readonly text: string
  readonly dwaIDs: ReadonlyArray<Orchestration.NodeID>
}

export interface Index {
  readonly occupations: number
  readonly tasks: number
  readonly dwas: number
  readonly forOccupation: (id: Orchestration.NodeID) => ReadonlyArray<Task>
}

export const parse = (text: string): Effect.Effect<Index, ParseError> => {
  const built = buildIndex(text)
  if (built instanceof ParseError) return Effect.fail(built)
  return Effect.succeed(built)
}

const HEADER = "onet_soc\ttask_id\tdwa_id\ttask"
const decodeNodeID = Schema.decodeUnknownOption(Orchestration.NodeID)

interface MutableTask {
  readonly taskID: string
  readonly text: string
  readonly dwaSet: Set<Orchestration.NodeID>
  readonly dwaList: Orchestration.NodeID[]
}

interface Accumulator {
  readonly byOccupation: Map<Orchestration.NodeID, Map<string, MutableTask>>
  readonly allDwas: Set<Orchestration.NodeID>
  taskCount: number
}

function buildIndex(text: string): Index | ParseError {
  const rawLines = text.split("\n")
  const lines = rawLines.at(-1) === "" ? rawLines.slice(0, -1) : rawLines
  if (lines[0] !== HEADER) {
    return new ParseError({ line: 1, message: "Invalid or missing task-map TSV header" })
  }

  const initial: Accumulator = {
    byOccupation: new Map(),
    allDwas: new Set(),
    taskCount: 0,
  }

  const accumulated = lines.slice(1).reduce<Accumulator | ParseError>((acc, rawLine, index) => {
    if (acc instanceof ParseError) return acc
    const line = index + 2
    if (rawLine.includes("\r")) {
      return new ParseError({ line, message: "Carriage return is not allowed in task-map TSV" })
    }
    const fields = rawLine.split("\t")
    if (fields.length !== 4) {
      return new ParseError({ line, message: `Expected 4 tab-separated columns, got ${fields.length}` })
    }
    if (fields.some((field) => field.trim().length === 0)) {
      return new ParseError({ line, message: "Task-map TSV columns must not be blank" })
    }
    const socOption = decodeNodeID(fields[0])
    if (Option.isNone(socOption)) {
      return new ParseError({ line, message: "Invalid occupation ID" })
    }
    const dwaOption = decodeNodeID(fields[2])
    if (Option.isNone(dwaOption)) {
      return new ParseError({ line, message: "Invalid DWA ID" })
    }

    const soc = socOption.value
    const taskID = fields[1].trim()
    const dwaID = dwaOption.value
    const taskText = fields[3]

    acc.allDwas.add(dwaID)

    const existingOccupation = acc.byOccupation.get(soc)
    const occupationTasks = existingOccupation ?? new Map<string, MutableTask>()
    if (!existingOccupation) {
      acc.byOccupation.set(soc, occupationTasks)
    }

    const existingTask = occupationTasks.get(taskID)
    if (existingTask) {
      if (!existingTask.dwaSet.has(dwaID)) {
        existingTask.dwaSet.add(dwaID)
        existingTask.dwaList.push(dwaID)
      }
      return acc
    }

    occupationTasks.set(taskID, {
      taskID,
      text: taskText,
      dwaSet: new Set([dwaID]),
      dwaList: [dwaID],
    })
    acc.taskCount += 1
    return acc
  }, initial)

  if (accumulated instanceof ParseError) return accumulated

  const frozenByOccupation = new Map<Orchestration.NodeID, ReadonlyArray<Task>>(
    Array.from(accumulated.byOccupation.entries(), (pair) => [
      pair[0],
      Array.from(pair[1].values(), (entry) => ({
        taskID: entry.taskID,
        text: entry.text,
        dwaIDs: entry.dwaList,
      })),
    ]),
  )

  return {
    occupations: frozenByOccupation.size,
    tasks: accumulated.taskCount,
    dwas: accumulated.allDwas.size,
    forOccupation: (id) => frozenByOccupation.get(id) ?? [],
  }
}
