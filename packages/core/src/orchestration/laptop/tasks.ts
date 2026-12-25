export * as LaptopTasks from "./tasks.js"

import crypto from "crypto"
import path from "path"
import { readFile } from "fs/promises"
import { Effect, Schema, Scope } from "effect"
import { ToolFailure } from "@opencode/ai/effect"
import { HarnessFirewall } from "../../harness/firewall.js"
import { LaptopAdapters } from "./adapters/index.js"
import { LaptopOfficeAdapter } from "./adapters/office.js"
import { LaptopPdfAdapter } from "./adapters/pdf.js"
import { LaptopAndroid } from "./android.js"
import { LaptopCards } from "./cards.js"
import { LaptopHandoffHuman } from "./handoff-human.js"
import { LaptopMacro } from "./macro.js"
import { LaptopMemory } from "./memory.js"
import { LaptopOutbox } from "./outbox.js"
import type { LaptopPlan } from "./plan.js"
import { LaptopPortal } from "./portal.js"
import { LaptopReport } from "./report.js"
import { LaptopSandbox } from "./sandbox.js"
import { LaptopSecrets } from "./secrets.js"
import { LaptopSnapshot } from "./snapshot.js"
import { LaptopStages } from "./stages.js"
import { LaptopTemplates } from "./templates.js"
import type { LaptopTriggers } from "./triggers.js"
import { LaptopVideo } from "./video.js"
import { LaptopVision } from "./vision.js"
import { LaptopVm } from "./vm.js"

/**
 * The laptop job tools: templates (`H6`), stages (`D7`), report (`H7`), recording (`C2`), outbox (`G10`), human takeover (`H3`) and
 * document adapters (`D3`). The plugin gates every call first; a call that writes outside the workspace or records also asks.
 */

const text = (description: string) => Schema.optionalKey(Schema.String).annotate({ description })

export const TaskInput = Schema.Struct({
  action: Schema.Literals(["templates", "use_template", "create_job", "start_stage", "complete_stage", "resume_job", "record", "report", "run", "run_status", "run_stop", "snapshot", "undo", "note"]).annotate({
    description:
      "run: a long shell command in the background, watched and stopped with the agent; you are woken when it ends. snapshot: keep a copy of a folder before you change it; undo: put that folder back. note: a fact kept in view through compaction.",
  }),
  command: text("Shell command for run."),
  workdir: text("Absolute folder run starts in; default your own files folder."),
  silentMinutes: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 240 }))).annotate({ description: "For run: no output for this long counts as stuck. Default 10." }),
  restarts: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 5 }))).annotate({ description: "For run: how often to start it again after a crash or when stuck. Default 0; only for commands that are safe to repeat." }),
  folder: text("Absolute folder for snapshot."),
  note: text("The fact for note."),
  template: text("Template id for use_template."),
  inputs: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)).annotate({ description: "The template's input values." }),
  title: text("Title of the job or report."),
  stages: Schema.optionalKey(Schema.Array(Schema.Struct({ title: Schema.String, goal: Schema.String, expectedResult: Schema.String }))).annotate({
    description: "Stages of a long job, in order, for create_job.",
  }),
  job: text("Job id; for run_status and run_stop the id that run gave."),
  stage: text("Stage id."),
  passed: Schema.optionalKey(Schema.Boolean),
  summary: text("What the stage did."),
  handoff: text("What the next stage must know; saved to a file it is given."),
  outcome: Schema.optionalKey(Schema.Literals(["completed", "partial", "failed", "stopped"])),
  uncertainties: Schema.optionalKey(Schema.Array(Schema.String)).annotate({ description: "What you could not confirm, for the report." }),
  video: text("Path of a recording to link from the report."),
  seconds: Schema.optionalKey(Schema.Number).annotate({ description: "How long to record, 1 to 60." }),
})

export const OutboxInput = Schema.Struct({
  action: Schema.Literals(["stage", "list", "release"]),
  file: text("The file to hand over."),
  destination: text("Absolute path the owner receives it at."),
  choose: Schema.optionalKey(Schema.Boolean).annotate({ description: "For release: show the list in a window where the person ticks which files leave." }),
})

export const TakeoverInput = Schema.Struct({
  reason: Schema.String.annotate({ description: "What the person must do, such as signing in or solving a CAPTCHA." }),
  banner: Schema.optionalKey(Schema.Boolean).annotate({ description: "Also keep a small window on the screen that says the person is in control." }),
})

export const DocumentInput = Schema.Struct({
  action: Schema.Literals(["info", "text", "convert", "render", "merge"]),
  file: text("Absolute path of the document."),
  files: Schema.optionalKey(Schema.Array(Schema.String)).annotate({ description: "PDFs to merge, in order." }),
  format: Schema.optionalKey(Schema.Literals(["pdf", "csv", "txt", "docx", "xlsx", "odt", "html"])),
  output: text("Absolute output path: a folder for convert and render, a file for merge."),
})

export interface Deps {
  readonly plan: LaptopPlan.Plan | undefined
  readonly budget: LaptopTriggers.BudgetVerdict
  readonly sessionID: string
  readonly workspaceId: string | undefined
  readonly outboxDir: string
  readonly ask: (summary: string) => Effect.Effect<void, ToolFailure>
  readonly capture: (file: string) => Effect.Effect<string, { readonly message: string }>
  /** What the person can change while they hold the desktop. */
  readonly observe: () => Effect.Effect<LaptopHandoffHuman.ObservationSnapshot>
  /** A question that is asked each time, whatever was allowed before. */
  readonly sure: (summary: string, reason: string) => Effect.Effect<void, ToolFailure>
  readonly card: (card: LaptopCards.Card) => Effect.Effect<LaptopCards.Answer, ToolFailure>
  readonly banner: (html: string) => Effect.Effect<void, never, Scope.Scope>
  readonly turns: () => Effect.Effect<ReadonlyArray<LaptopMemory.ContextTurn>>
  readonly run: (input: { readonly command: string; readonly workdir?: string; readonly silentMinutes?: number; readonly restarts?: number }) => Effect.Effect<string, ToolFailure>
  readonly runs: (id?: string) => Effect.Effect<string>
  readonly stopRun: (id: string) => Effect.Effect<string, ToolFailure>
}

const COPY_LIMIT = { files: 20_000, bytes: 500_000_000 }
/** Counted by a program of its own: walking a home folder here would stop the server. */
const copyable = (folder: string) =>
  LaptopVision.exec("sh", ["-c", `find "$1" -type f -printf '%s\\n' | head -n ${COPY_LIMIT.files + 1} | awk '{ n++; s += $1 } END { print n + 0, s + 0 }'`, "sh", folder]).pipe(
    Effect.mapError(failure),
    Effect.flatMap((out) => {
      const [files = 0, bytes = 0] = out.trim().split(" ").map(Number)
      return files > COPY_LIMIT.files || bytes > COPY_LIMIT.bytes ? Effect.fail(fail(`${folder} is too large to copy; name the smaller folder you will change`)) : Effect.succeed(files)
    }),
  )

const fail = (message: string) => new ToolFailure({ message })
const failure = (error: { readonly message: string }) => fail(error.message)
const need = (value: string | undefined, what: string) => (value ? Effect.succeed(value) : Effect.fail(fail(`Give ${what}`)))
const result = <A extends { readonly ok: true }>(value: A | { readonly ok: false; readonly error: string }) =>
  value.ok ? Effect.succeed(value) : Effect.fail(fail(value.error))

/** These tools write as the user, not through the sandbox, so protected paths are refused here. */
const writable = (target: string) => {
  if (!path.isAbsolute(target)) return Effect.fail(fail(`Give an absolute path, not "${target}"`))
  const denied = HarnessFirewall.check({ target, operation: "write", roots: HarnessFirewall.inventory() })
  return denied ? Effect.fail(fail(denied.message)) : Effect.succeed(target)
}

export const task = (input: typeof TaskInput.Type, deps: Deps): Effect.Effect<string, ToolFailure> =>
  Effect.gen(function* () {
    if (input.action === "templates")
      return LaptopTemplates.list().map((item) => `${item.id}: ${item.name} (${item.inputs.map((field) => `${field.name}${field.required === false ? "?" : ""}`).join(", ")})`).join("\n") || "no templates"
    if (input.action === "use_template") {
      const made = yield* result(LaptopTemplates.instantiate(yield* need(input.template, "a template id"), input.inputs ?? {}))
      return `${made.task.name}\nAccess profile: ${made.task.profile}. Allowed apps: ${made.task.allowApps?.join(", ") ?? "as configured"}. Allowed sites: ${made.task.allowDomains?.join(", ") ?? "as configured"}.\n\n${made.task.prompt}`
    }
    if (input.action === "create_job") {
      const made = yield* result(LaptopStages.createJob({ title: input.title ?? "", workspaceId: deps.workspaceId ?? deps.sessionID, stages: input.stages ?? [] }))
      return `job ${made.job.id}\n${made.job.stages.map((stage) => `${stage.id}: ${stage.title}`).join("\n")}`
    }
    if (input.action === "start_stage") {
      const started = yield* result(LaptopStages.startStage(yield* need(input.job, "a job id"), yield* need(input.stage, "a stage id"), deps.sessionID))
      return `started ${started.stage.id}: ${started.stage.goal}\nExpected: ${started.stage.expectedResult}\nEarlier results to read first: ${started.previousHandoffs.join(", ") || "none"}`
    }
    if (input.action === "run") return yield* deps.run({ command: yield* need(input.command, "a command"), ...(input.workdir ? { workdir: input.workdir } : {}), ...(input.silentMinutes ? { silentMinutes: input.silentMinutes } : {}), ...(input.restarts ? { restarts: input.restarts } : {}) })
    if (input.action === "run_status") return yield* deps.runs(input.job)
    if (input.action === "run_stop") return yield* deps.stopRun(yield* need(input.job, "the job id"))
    if (input.action === "note") {
      LaptopMemory.appendWorkingNote(deps.sessionID, yield* need(input.note?.trim(), "a note"))
      return "noted"
    }
    if (input.action === "snapshot") {
      const folder = yield* writable(yield* need(input.folder, "a folder"))
      if (LaptopSecrets.isCredentialPath(folder)) return yield* fail(`Refused: "${folder}" holds credentials`)
      const files = yield* copyable(folder)
      yield* deps.ask(`keep a copy of ${folder} (${files} files)`)
      const kept = yield* LaptopSnapshot.create({ taskID: deps.sessionID, targetDir: folder, preferReflink: true }).pipe(Effect.mapError(failure))
      return `kept ${files} files of ${kept.targetDir} as ${kept.id}; undo puts them back`
    }
    if (input.action === "undo") {
      const kept = LaptopSnapshot.findByTaskId(deps.sessionID)
      if (!kept) return yield* fail("There is no snapshot of this session to go back to")
      yield* writable(kept.targetDir)
      const { diff } = yield* LaptopSnapshot.rollbackByTaskId(deps.sessionID, { dryRun: true }).pipe(Effect.mapError(failure))
      if (!diff.hasChanges) return `nothing changed in ${kept.targetDir} since the snapshot`
      yield* deps.sure(`put ${kept.targetDir} back as it was at ${kept.createdAt}`, `Everything that changed there since then is lost, your own changes too.\n${diff.summary.slice(0, 3000)}`)
      const now = yield* LaptopSnapshot.rollbackByTaskId(deps.sessionID, { dryRun: true }).pipe(Effect.mapError(failure))
      if (now.diff.summary !== diff.summary) return yield* fail("The folder changed while you were being asked, so nothing was put back. Ask again.")
      const done = yield* LaptopSnapshot.rollbackByTaskId(deps.sessionID).pipe(Effect.mapError(failure))
      return `put back ${done.restored.length} files and removed ${done.removed.length} new ones in ${kept.targetDir}`
    }
    if (input.action === "complete_stage") {
      const written = input.handoff
        ? undefined
        : LaptopMemory.compactAtBoundary({
            taskID: deps.sessionID,
            stepBoundary: !deps.plan?.steps.some((step) => step.status === "in_progress"),
            turns: yield* deps.turns(),
            maxInlineTurns: 2,
          }).handoffSummary
      const handoff = input.handoff ?? written
      const ended = yield* result(
        LaptopStages.completeStage(yield* need(input.job, "a job id"), yield* need(input.stage, "a stage id"), {
          ownerToken: deps.sessionID,
          passed: input.passed === true,
          summary: input.summary ?? "",
          ...(handoff ? { handoffContent: handoff } : {}),
        }),
      )
      return `${ended.job.stages.map((stage) => `${stage.id} [${stage.status}] ${stage.title}`).join("\n")}${ended.handoffFile ? `\nhandoff: ${ended.handoffFile}` : ""}`
    }
    if (input.action === "resume_job") {
      const found = LaptopStages.resumeJob(yield* need(input.job, "a job id"))
      if (!found.found) return yield* fail(`No job ${input.job}`)
      return found.nextStage ? `next: ${found.nextStage.id} ${found.nextStage.title}\nread first: ${found.handoffFiles.join(", ") || "nothing"}` : "every stage is complete"
    }
    if (input.action === "record") {
      const seconds = Math.min(60, Math.max(1, input.seconds ?? 5))
      yield* deps.ask(`record the screen for ${seconds} seconds`)
      const file = path.join(LaptopMacro.home(), "recordings", `${crypto.randomUUID()}.webm`)
      const video = yield* LaptopVideo.recordSession({ outputFile: file, captureFrame: deps.capture, frameCount: seconds * 2, intervalMs: 500 }).pipe(Effect.mapError(failure))
      return `recorded ${video.path}; pass it as video to report`
    }
    const report = LaptopReport.build({
      taskID: deps.sessionID,
      title: input.title ?? deps.plan?.task ?? "Laptop task",
      outcome: input.outcome ?? "partial",
      budget: deps.budget,
      ...(deps.plan ? { plan: deps.plan } : {}),
      ...(input.video ? { videoPath: input.video } : {}),
      ...(input.uncertainties ? { uncertainties: input.uncertainties } : {}),
    })
    LaptopReport.save(report)
    return `${LaptopReport.formatMarkdown(report)}\n[saved in ${LaptopReport.defaultReportsDir()}]`
  })

export const outbox = (input: typeof OutboxInput.Type, deps: Deps): Effect.Effect<string, ToolFailure> =>
  Effect.gen(function* () {
    if (input.action === "stage") {
      const file = yield* need(input.file, "a file")
      if (LaptopSecrets.isCredentialPath(file)) return yield* fail(`Refused: "${file}" is a credential path`)
      const destination = yield* writable(yield* need(input.destination, "a destination"))
      const item = yield* LaptopOutbox.stage({ outboxDir: deps.outboxDir, kind: "file", label: path.basename(file), destination, sourceFile: file }).pipe(Effect.mapError(failure))
      return `staged ${item.id}: ${item.label} (${item.sizeBytes} bytes) for ${item.destination}. Nothing leaves until release is approved.`
    }
    const items = LaptopOutbox.list(deps.outboxDir)
    if (input.action === "list") return items.map((item) => `${item.id} [${item.status}] ${item.label} -> ${item.destination}`).join("\n") || "outbox is empty"
    const pending = items.filter((item) => item.status === "pending")
    if (pending.length === 0) return yield* fail("Nothing is waiting in the outbox")
    yield* Effect.forEach(pending, (item) => writable(item.destination))
    if (input.choose) {
      const expiresAt = Date.now() + 5 * 60_000
      const answer = yield* deps.card(LaptopOutbox.buildReleaseCard(deps.outboxDir, { expiresAt }))
      const seen = new Set(pending.map((item) => item.id))
      const done = yield* LaptopOutbox.applyApproval(deps.outboxDir, { approved: answer.action === "approve", selectedIds: answer.checked.filter((id) => seen.has(id)), expiresAt }).pipe(Effect.mapError(failure))
      return `released ${done.released.map((item) => item.destination).join(", ") || "nothing"}; held back ${done.rejected.map((item) => item.label).join(", ") || "nothing"}`
    }
    yield* deps.ask(`release ${pending.map((item) => `${item.label} (${item.sizeBytes} bytes) to ${item.destination}`).join("; ")}`)
    // Only what the person saw is released, not something staged while they were deciding.
    const done = yield* LaptopOutbox.applyApproval(deps.outboxDir, { approved: true, selectedIds: pending.map((item) => item.id) }).pipe(Effect.mapError(failure))
    return `released ${done.released.map((item) => item.destination).join(", ")}`
  })

/** Hands the desktop to the person, waits for their answer, then reads the screen again and says what they changed. */
export const takeover = (input: typeof TakeoverInput.Type, deps: Deps): Effect.Effect<string, ToolFailure> =>
  Effect.scoped(Effect.gen(function* () {
    const controller = LaptopHandoffHuman.createController({ task: deps.plan?.task ?? "laptop task", ...(deps.workspaceId ? { workspaceId: deps.workspaceId } : {}) })
    yield* controller.takeover(input.reason, yield* deps.observe())
    if (input.banner) yield* deps.banner(LaptopCards.bannerHtml(controller.banner()))
    yield* deps.ask(`take over: ${input.reason} Approve when you are done [${crypto.randomUUID()}]`)
    return (yield* controller.resume(deps.observe)).guidance
  }))

export const document = (input: typeof DocumentInput.Type, deps: Deps): Effect.Effect<string, ToolFailure> =>
  Effect.gen(function* () {
    const pdf = input.action === "merge" || /\.pdf$/i.test(input.file ?? "")
    const climb = <A>(run: Effect.Effect<A, { readonly message: string }>) =>
      LaptopAdapters.runOnLadder({ adapter: pdf ? "pdf" : "office", action: input.action, run }).pipe(Effect.map((done) => done.value), Effect.mapError(failure))
    if (input.action === "merge") {
      const output = yield* writable(yield* need(input.output, "an output file"))
      yield* deps.ask(`merge ${(input.files ?? []).join(", ")} into ${output}`)
      return `merged ${(yield* climb(LaptopPdfAdapter.merge(input.files ?? [], output))).inputCount} files into ${output}`
    }
    const file = yield* need(input.file, "a file")
    if (input.action === "info" || input.action === "text") {
      yield* deps.ask(`read ${file}`)
      if (input.action === "info" && !pdf) return yield* fail("info reads PDFs; use text for an office file")
      return input.action === "info" ? JSON.stringify(yield* climb(LaptopPdfAdapter.info(file))) : yield* climb(pdf ? LaptopPdfAdapter.extractText(file, { layout: true }) : LaptopOfficeAdapter.inspectText(file))
    }
    const output = yield* writable(yield* need(input.output, "an output folder"))
    yield* deps.ask(`${input.action} ${file} into ${output}`)
    if (input.action === "render") return (yield* climb(LaptopPdfAdapter.renderPages(file, output))).join("\n")
    return `wrote ${(yield* climb(LaptopOfficeAdapter.convert(file, input.format ?? "pdf", output))).outputFile}`
  })

/** Optional backends for laptop_doctor: what each needs, and whether it is here. */
export const backends = Effect.gen(function* () {
  const portal = yield* LaptopPortal.probe()
  const video = yield* LaptopVideo.probeCapabilities()
  const android = LaptopAndroid.probeAndroidHost()
  const vm = LaptopVm.probeVmHost()
  const containers = Object.keys(LaptopSandbox.containerBackendDecision().probedRuntimes).filter((name) => name !== "bwrap")
  return [
    ...LaptopAdapters.probe().map((item) => `${item.adapter} documents: ${item.available ? "ready" : "a program is missing"}`),
    `screen recording: ${video.ffmpeg ? "ready" : "ffmpeg is missing"}`,
    `remote-desktop portal: ${portal.available ? `version ${portal.version ?? "unknown"}` : "not available"}`,
    `android devices: ${android.adbBinary ? "adb found; laptop_virtual attach android:<serial>" : "adb is missing"}`,
    `virtual machines: ${vm.ready ? "ready; laptop_virtual attach vm:<qmp socket>" : `missing ${vm.missing.join(", ")}`}`,
    `containers: not used, the sandbox and virtual desktop do this work${containers.length > 0 ? ` (found: ${containers.join(", ")})` : ""}`,
  ].join("\n")
})

/** A Windows guest writes its UI Automation tree to a file both sides see; without that file only its screen is known. */
const windowsGuest = (address: string) => {
  const [qmpSocket = "", tree] = address.split("|")
  return LaptopVm.createVmWorkspace({
    qmpSocket,
    guestOs: "windows",
    ...(tree
      ? {
          readGuestTree: (app) =>
            Effect.tryPromise({ try: () => readFile(tree, "utf8"), catch: () => new LaptopVision.VisionError({ message: `The Windows guest has not written ${tree}` }) }).pipe(
              Effect.map(LaptopVm.parseUiAutomationTree),
              Effect.map((nodes) => (app ? nodes.filter((node) => node.name.toLowerCase().includes(app.toLowerCase())) : nodes)),
            ),
        }
      : {}),
  })
}

/** A running Android device or virtual machine as this session's workspace. */
export const attach = (target: string) => {
  const [, kind, address] = /^(android|vm|windows):(.+)$/.exec(target) ?? []
  return kind === "android" && address
    ? LaptopAndroid.createAndroidWorkspace({ serial: address })
    : kind === "vm" && address
      ? LaptopVm.createVmWorkspace({ qmpSocket: address })
      : kind === "windows" && address
        ? windowsGuest(address)
        : undefined
}
