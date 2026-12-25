import { describe, expect } from "bun:test"
import fs from "node:fs/promises"
import path from "path"
import { LaptopPanic } from "@opencode/core/orchestration/laptop/panic"
import { LaptopPlugin } from "@opencode/core/orchestration/laptop/plugin"
import { LaptopRecall } from "@opencode/core/orchestration/laptop/recall"
import { LaptopVoice } from "@opencode/core/orchestration/laptop/voice"
import { Permission } from "@opencode/core/permission"
import { SessionMessage } from "@opencode/core/session/message"
import { Effect, Layer, Ref } from "effect"
import { withEnv } from "../fixture/env"
import { loudWav } from "../fixture/wav"
import { tmpdirScoped } from "../fixture/tmpdir"
import { testEffect } from "../lib/effect"
import { orchestrationLayer, ROUTING_FIXTURE_DIR } from "../lib/orchestration"
import { executeTool } from "../lib/tool"

const it = testEffect(Layer.empty)

// PATH holds only the fakes: a test must never reach the real microphone, speakers or screen.
const fixtures = (dir: string, scripts: Record<string, string>) =>
  Effect.promise(async () => {
    const bin = path.join(dir, "bin")
    await fs.mkdir(bin, { recursive: true })
    await Promise.all(
      Object.entries(scripts).map(([name, body]) =>
        fs.writeFile(path.join(bin, name), `#!/bin/sh\necho "${name} $*" >> "${dir}/calls.log"\n${body}\n`, { mode: 0o755 }),
      ),
    )
    return bin
  })
const calls = (dir: string) => Effect.promise(() => fs.readFile(path.join(dir, "calls.log"), "utf8").catch(() => ""))

const config = { whisperModel: "/models/base.bin", piperVoice: "/voices/en.onnx", wakeWord: "hey laptop" }

/** A recorder that touches the file, and a transcriber that answers from a queue file, one line per call. */
const scripted = (dir: string, transcripts: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    yield* Effect.promise(() => fs.writeFile(path.join(dir, "queue"), transcripts.join("\n") + "\n"))
    yield* Effect.promise(() => fs.writeFile(path.join(dir, "loud.wav"), loudWav()))
    return yield* fixtures(dir, {
      arecord: `for last; do :; done; /usr/bin/cp "${dir}/loud.wav" "$last"`,
      "whisper-cli": `line=$(/usr/bin/head -n 1 "${dir}/queue"); /usr/bin/tail -n +2 "${dir}/queue" > "${dir}/queue.next"; /usr/bin/mv "${dir}/queue.next" "${dir}/queue"; printf '[00:00:00.000 --> 00:00:02.000]   %s\\n' "$line"`,
      paplay: "true",
      "espeak-ng": "true",
    })
  })

describe("Phase 7.7: the voice loop (#15)", () => {
  it.live("a wake phrase with a command in the same breath becomes a prompt", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const bin = yield* scripted(dir.path, ["Hey laptop, open my invoices folder"])
      const prompts = yield* Ref.make<ReadonlyArray<string>>([])
      yield* withEnv({ PATH: bin }, () =>
        Effect.gen(function* () {
          const voice = yield* LaptopVoice.make({ prompt: (_s, text) => Ref.update(prompts, (list) => [...list, text]), config: () => config })
          expect(yield* voice.step("ses_a")).toBe("heard")
          expect(yield* Ref.get(prompts)).toEqual(["[spoken] open my invoices folder"])
          expect((yield* voice.status()).heard).toBe(1)
        }),
      )
    }),
  )

  it.live("the wake phrase alone takes a second slice for the command; chatter without it is ignored", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const bin = yield* scripted(dir.path, ["we should order lunch", "hey laptop", "summarise today's mail", "nothing"])
      const prompts = yield* Ref.make<ReadonlyArray<string>>([])
      yield* withEnv({ PATH: bin }, () =>
        Effect.gen(function* () {
          const voice = yield* LaptopVoice.make({ prompt: (_s, text) => Ref.update(prompts, (list) => [...list, text]), config: () => config })
          expect(yield* voice.step("ses_a")).toBe("idle")
          expect(yield* Ref.get(prompts)).toEqual([])
          expect(yield* voice.step("ses_a")).toBe("heard")
          expect(yield* Ref.get(prompts)).toEqual(["[spoken] summarise today's mail"])
        }),
      )
    }),
  )

  it.live("a missing microphone or model is reported, not thrown, and the kill switch pauses listening", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const none = yield* fixtures(dir.path, {})
      const prompts = yield* Ref.make<ReadonlyArray<string>>([])
      yield* withEnv({ PATH: none }, () =>
        Effect.gen(function* () {
          const voice = yield* LaptopVoice.make({ prompt: (_s, text) => Ref.update(prompts, (list) => [...list, text]), config: () => config })
          expect(yield* voice.step("ses_a")).toBe("error")
          expect((yield* voice.status()).lastError).toContain("No microphone recorder")
        }),
      )
      const home = yield* tmpdirScoped()
      yield* withEnv({ PATH: none, OPENCODE_HARNESS_HOME: home.path }, () =>
        Effect.gen(function* () {
          const voice = yield* LaptopVoice.make({ prompt: () => Effect.void, config: () => config })
          yield* LaptopPanic.engage("test")
          expect(yield* voice.step("ses_a")).toBe("paused")
        }),
      )
    }),
  )

  it.live("a finished Session is confirmed aloud in two short sentences, but only the bound Session", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const bin = yield* scripted(dir.path, [])
      yield* withEnv({ PATH: bin }, () =>
        Effect.gen(function* () {
          const voice = yield* LaptopVoice.make({ prompt: () => Effect.void, config: () => ({ ...config, piperVoice: undefined }) })
          yield* voice.start("ses_a", { loop: false })
          yield* voice.confirm("ses_b", "Not mine.")
          yield* voice.confirm("ses_a", "Filed 3 invoices. Emptied the inbox. Sent the report to nobody.")
        }),
      )
      const log = yield* calls(dir.path)
      expect(log).toContain("espeak-ng -- Filed 3 invoices. Emptied the inbox.")
      expect(log).not.toContain("Not mine")
      expect(log).not.toContain("Sent the report")
    }),
  )
})

describe("Phase 7.7: the recall and voice tools", () => {
  it.live("recall is off until configured, then searches stored memory and forgets on request", () =>
    Effect.gen(function* () {
      const home = yield* tmpdirScoped()
      yield* withEnv({ OPENCODE_HARNESS_HOME: home.path }, () =>
        Effect.gen(function* () {
          const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { laptop: { screen_memory: { enabled: true } } })
          const off = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { laptop: true })
          const unsubscribe = yield* h.bus.listen((event) =>
            event.type === Permission.Event.Asked.type
              ? h.permissions.reply({ requestID: (event.data as { id: never }).id, reply: "once" }).pipe(Effect.ignore)
              : Effect.void,
          )
          yield* Effect.addFinalizer(() => unsubscribe)
          const unsubscribeOff = yield* off.bus.listen((event) =>
            event.type === Permission.Event.Asked.type
              ? off.permissions.reply({ requestID: (event.data as { id: never }).id, reply: "once" }).pipe(Effect.ignore)
              : Effect.void,
          )
          yield* Effect.addFinalizer(() => unsubscribeOff)
          const call = (harness: typeof h, id: string, input: unknown) =>
            executeTool(harness.tools, {
              sessionID: harness.caller.id,
              agent: LaptopPlugin.AGENT,
              messageID: SessionMessage.ID.make(`msg_${id}`),
              call: { type: "tool-call", id, name: "laptop_recall", input },
            })
          const refused = yield* call(off, "off", { action: "search", query: "anything" })
          expect(refused.status).toBe("error")
          expect(JSON.stringify(refused)).toContain("Screen memory is off")

          const db = LaptopRecall.open()
          LaptopRecall.store(db, { kind: "screen", text: "ERROR: ECONNREFUSED 127.0.0.1:5432 while connecting to postgres" })
          db.close()
          const found = yield* call(h, "search", { action: "search", query: "ECONNREFUSED postgres" })
          expect(found.status).toBe("completed")
          expect(JSON.stringify(found)).toContain("ECONNREFUSED")
          expect(JSON.stringify(yield* call(h, "status", { action: "status" }))).toContain('entries\\":1')
          expect(JSON.stringify(yield* call(h, "forget", { action: "forget", minutes: 60 }))).toContain("forgot 1 entries")
          expect(JSON.stringify(yield* call(h, "again", { action: "search", query: "ECONNREFUSED" }))).toContain("nothing found")
        }),
      )
    }),
  )

  it.live("push-to-talk returns the transcript and speak says it aloud", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const bin = yield* scripted(dir.path, ["what is on my calendar today"])
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { laptop: { voice: { whisper_model: "/models/base.bin" } } })
      const unsubscribe = yield* h.bus.listen((event) =>
        event.type === Permission.Event.Asked.type
          ? h.permissions.reply({ requestID: (event.data as { id: never }).id, reply: "once" }).pipe(Effect.ignore)
          : Effect.void,
      )
      yield* Effect.addFinalizer(() => unsubscribe)
      const call = (id: string, input: unknown) =>
        withEnv({ PATH: bin }, () =>
          executeTool(h.tools, {
            sessionID: h.caller.id,
            agent: LaptopPlugin.AGENT,
            messageID: SessionMessage.ID.make(`msg_${id}`),
            call: { type: "tool-call", id, name: "laptop_voice", input },
          }),
        )
      expect(JSON.stringify(yield* call("listen", { action: "listen", seconds: 3 }))).toContain("what is on my calendar today")
      expect(JSON.stringify(yield* call("speak", { action: "speak", text: "Two meetings today." }))).toContain("espeak-ng")
      expect(yield* calls(dir.path)).toContain("espeak-ng -- Two meetings today.")
    }),
  )
})
