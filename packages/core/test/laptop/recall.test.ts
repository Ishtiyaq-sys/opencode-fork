import { describe, expect } from "bun:test"
import fs from "node:fs/promises"
import path from "path"
import { LaptopRecall } from "@opencode/core/orchestration/laptop/recall"
import { LaptopSpeech } from "@opencode/core/orchestration/laptop/speech"
import { Effect, Layer } from "effect"
import { withEnv } from "../fixture/env"
import { loudWav } from "../fixture/wav"
import { tmpdirScoped } from "../fixture/tmpdir"
import { testEffect } from "../lib/effect"

const it = testEffect(Layer.empty)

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

const database = () =>
  Effect.gen(function* () {
    const dir = yield* tmpdirScoped()
    const db = LaptopRecall.open(path.join(dir.path, "memory.sqlite"))
    yield* Effect.addFinalizer(() => Effect.sync(() => db.close()))
    return { db, dir: dir.path }
  })

const MINUTE = 60_000

describe("Phase 7.7: screen and audio memory (#14)", () => {
  it.live("stores text, skips near-duplicates and noise, and redacts secrets before they touch disk", () =>
    Effect.gen(function* () {
      const { db } = yield* database()
      yield* withEnv({ OPENCODE_TEST_API_TOKEN: "tok_live_supersecretvalue" }, () =>
        Effect.sync(() => {
          expect(LaptopRecall.store(db, { kind: "screen", text: "error: cannot find module react-dom at build step" })).toBeDefined()
          // Same screen a minute later: not news.
          expect(LaptopRecall.store(db, { kind: "screen", text: "error: cannot find module react-dom at build step  " })).toBeUndefined()
          expect(LaptopRecall.store(db, { kind: "screen", text: "ok" })).toBeUndefined()
          expect(LaptopRecall.store(db, { kind: "screen", text: "export TOKEN=tok_live_supersecretvalue then deploy the app" })).toBeDefined()
          // Dedupe is per kind: the same words heard aloud are a separate memory.
          expect(LaptopRecall.store(db, { kind: "audio", text: "error: cannot find module react-dom at build step" })).toBeDefined()
        }),
      )
      const rows = db.query<{ text: string }, []>("SELECT text FROM entry").all().map((row) => row.text).join("\n")
      expect(rows).not.toContain("supersecretvalue")
      expect(rows).toContain("SECRET_OPENCODE_TEST_API_TOKEN")
    }),
  )

  it.live("full-text search finds what was on screen, newest first, within a time window and kind", () =>
    Effect.gen(function* () {
      const { db } = yield* database()
      const now = Date.now()
      LaptopRecall.store(db, { kind: "screen", at: now - 90 * MINUTE, text: "Traceback: KeyError invoice_total in billing.py" })
      LaptopRecall.store(db, { kind: "screen", at: now - 20 * MINUTE, text: "npm ERR! missing script: build in package.json" })
      LaptopRecall.store(db, { kind: "audio", at: now - 5 * MINUTE, text: "remind me to fix the missing script before standup" })
      expect(LaptopRecall.search(db, "missing script", { now }).map((entry) => entry.kind)).toEqual(["audio", "screen"])
      expect(LaptopRecall.search(db, "missing script", { now, sinceMinutes: 10 }).map((entry) => entry.kind)).toEqual(["audio"])
      expect(LaptopRecall.search(db, "missing script", { now, kind: "screen" })).toHaveLength(1)
      expect(LaptopRecall.search(db, "KeyError", { now })[0]?.text).toContain("[KeyError]")
      expect(LaptopRecall.search(db, "nonexistentword", { now })).toEqual([])
      expect(LaptopRecall.recent(db, 30, 10, now)).toHaveLength(2)
    }),
  )

  it.live("hostile search text is only ever words", () =>
    Effect.gen(function* () {
      const { db } = yield* database()
      LaptopRecall.store(db, { kind: "screen", text: "the quarterly invoice report is ready" })
      expect(LaptopRecall.matchQuery('invoice" OR 1=1 --')).toBe('"invoice" "OR" "11"')
      expect(() => LaptopRecall.search(db, '"; DROP TABLE entry; --')).not.toThrow()
      expect(() => LaptopRecall.search(db, "* NEAR(a b) :")).not.toThrow()
      expect(LaptopRecall.search(db, "***")).toEqual([])
      expect(LaptopRecall.count(db)).toBe(1)
    }),
  )

  it.live("retention prunes old entries and forget removes the last minutes, search index included", () =>
    Effect.gen(function* () {
      const { db } = yield* database()
      const now = Date.now()
      LaptopRecall.store(db, { kind: "screen", at: now - 10 * 86_400_000, text: "ancient meeting notes about the offsite" })
      LaptopRecall.store(db, { kind: "screen", at: now - 2 * 86_400_000, text: "yesterday's deploy checklist for staging" })
      LaptopRecall.store(db, { kind: "screen", at: now - 3 * MINUTE, text: "a password reset email that should not be kept" })
      expect(LaptopRecall.prune(db, 7, now)).toBe(1)
      expect(LaptopRecall.search(db, "offsite", { now })).toEqual([])
      expect(LaptopRecall.forget(db, 10, now)).toBe(1)
      expect(LaptopRecall.search(db, "password", { now })).toEqual([])
      expect(LaptopRecall.count(db)).toBe(1)
    }),
  )

  it.live("similarity ignores order and flags near-identical captures", () =>
    Effect.sync(() => {
      expect(LaptopRecall.similarity("a b c d", "d c b a")).toBe(1)
      expect(LaptopRecall.similarity("a b c d", "w x y z")).toBe(0)
      expect(LaptopRecall.similarity("", "")).toBe(1)
    }),
  )

  it.live("a screen capture reads the window with OCR, and private windows are never captured", () =>
    Effect.gen(function* () {
      const { db, dir } = yield* database()
      const tsv = "level\tpage\tblock\tpar\tline\tword\tleft\ttop\twidth\theight\tconf\ttext\n5\t1\t1\t1\t1\t1\t10\t10\t50\t12\t95\tDeploy\n5\t1\t1\t1\t1\t2\t70\t10\t60\t12\t93\tfailed\n"
      yield* Effect.promise(() => fs.writeFile(path.join(dir, "ocr.tsv"), tsv))
      const bin = yield* fixtures(dir, {
        spectacle: `for last; do :; done; : > "$last"`,
        tesseract: `/usr/bin/cat "${dir}/ocr.tsv"`,
        xdotool: `echo "Terminal — build"`,
      })
      yield* withEnv({ PATH: bin, XDG_SESSION_TYPE: "x11", WAYLAND_DISPLAY: "" }, () =>
        Effect.gen(function* () {
          expect(yield* LaptopRecall.captureScreen(db)).toBe("stored")
          expect(yield* LaptopRecall.captureScreen(db)).toBe("skipped: unchanged")
        }),
      )
      expect(LaptopRecall.search(db, "deploy failed")[0]?.app).toBe("Terminal — build")
      const log = yield* calls(dir)
      expect(log).toContain("spectacle -b -n -a -o")

      const priv = yield* fixtures(path.join(dir, "p"), { spectacle: "exit 9", tesseract: "exit 9", xdotool: `echo "KeePassXC - Passwords"` })
      yield* withEnv({ PATH: priv, XDG_SESSION_TYPE: "x11", WAYLAND_DISPLAY: "" }, () =>
        Effect.gen(function* () {
          expect(yield* LaptopRecall.captureScreen(db)).toBe("skipped: private window")
        }),
      )
      // Wayland: the title comes from AT-SPI (python3), an incognito window is skipped, and an unknown window is not guessed.
      const incognito = yield* fixtures(path.join(dir, "w"), {
        spectacle: "exit 9",
        tesseract: "exit 9",
        python3: `echo '[{"path":[1,0],"role":"frame","name":"New Tab - Incognito"}]'`,
      })
      yield* withEnv({ PATH: incognito, XDG_SESSION_TYPE: "wayland" }, () =>
        Effect.gen(function* () {
          expect(yield* LaptopRecall.captureScreen(db)).toBe("skipped: private window")
        }),
      )
      const unknown = yield* fixtures(path.join(dir, "u"), { spectacle: "exit 9", tesseract: "exit 9", python3: "echo '[]'" })
      yield* withEnv({ PATH: unknown, XDG_SESSION_TYPE: "wayland" }, () =>
        Effect.gen(function* () {
          expect(yield* LaptopRecall.captureScreen(db)).toBe("skipped: window unknown")
        }),
      )
      expect(LaptopRecall.PRIVATE_TITLE.test("Mozilla Firefox (Private Browsing)")).toBe(true)
      expect(LaptopRecall.PRIVATE_TITLE.test("Terminal — build")).toBe(false)
    }),
  )

  it.live("an audio slice is recorded, transcribed locally, stored, and silence stores nothing", () =>
    Effect.gen(function* () {
      const { db, dir } = yield* database()
      yield* Effect.promise(() => fs.writeFile(path.join(dir, "loud.wav"), loudWav()))
      const bin = yield* fixtures(dir, {
        arecord: `for last; do :; done; /usr/bin/cp "${dir}/loud.wav" "$last"`,
        "whisper-cli": `printf '[00:00:00.000 --> 00:00:03.000]   Pull the action items from the planning meeting\\n'`,
      })
      yield* withEnv({ PATH: bin }, () =>
        Effect.gen(function* () {
          expect(yield* LaptopRecall.captureAudio(db, { seconds: 5, model: "/models/ggml-base.bin" })).toBe("stored")
        }),
      )
      expect(LaptopRecall.search(db, "action items", { kind: "audio" })).toHaveLength(1)
      expect(yield* calls(dir)).toContain("whisper-cli -m /models/ggml-base.bin -f")

      const quiet = yield* fixtures(path.join(dir, "q"), {
        arecord: `for last; do :; done; : > "$last"`,
        "whisper-cli": `printf '[00:00:00.000 --> 00:00:03.000]   [BLANK_AUDIO]\\n'`,
      })
      yield* withEnv({ PATH: quiet }, () =>
        Effect.gen(function* () {
          expect(yield* LaptopRecall.captureAudio(db, { seconds: 5, model: "/m" })).toBe("skipped: silence")
        }),
      )
    }),
  )
})

describe("Phase 7.7: local speech (#15)", () => {
  it.live("whisper output becomes plain text without timestamps or noise markers", () =>
    Effect.sync(() => {
      expect(
        LaptopSpeech.parseWhisper(
          "[00:00:00.000 --> 00:00:02.000]   Hey laptop,\n[00:00:02.000 --> 00:00:04.500]   open my invoices.\n[00:00:05.000 --> 00:00:06.000]   [BLANK_AUDIO]\n(music)\n",
        ),
      ).toBe("Hey laptop, open my invoices.")
      expect(LaptopSpeech.parseWhisper("")).toBe("")
    }),
  )

  it.live("the wake word is found through case and punctuation, and the command after it is returned", () =>
    Effect.sync(() => {
      expect(LaptopSpeech.afterWakeWord("Hey, Laptop! Open my invoices.", "hey laptop")).toBe("open my invoices")
      expect(LaptopSpeech.afterWakeWord("hey laptop", "Hey Laptop")).toBe("")
      expect(LaptopSpeech.afterWakeWord("hello there", "hey laptop")).toBeUndefined()
      expect(LaptopSpeech.afterWakeWord("anything", "")).toBeUndefined()
    }),
  )

  it.live("a spoken confirmation is two short sentences with no markup or code", () =>
    Effect.sync(() => {
      const summary = LaptopSpeech.spokenSummary("**Done.** I filed 3 invoices in `~/Invoices`. Then I emptied the folder. Finally I sent mail.\n```sh\nrm -rf x\n```")
      expect(summary).toBe("Done. I filed 3 invoices in ~/Invoices.")
      expect(LaptopSpeech.spokenSummary("x".repeat(1000)).length).toBe(280)
      expect(LaptopSpeech.spokenSummary("See ```a``` end.")).toContain("code omitted")
    }),
  )

  it.live("recording uses the first recorder installed with a 16 kHz mono WAV", () =>
    Effect.gen(function* () {
      expect(LaptopSpeech.recordArgs("arecord", "a.wav", 4)).toEqual(["-q", "-f", "S16_LE", "-r", "16000", "-c", "1", "-d", "4", "a.wav"])
      expect(LaptopSpeech.recordArgs("ffmpeg", "a.wav", 4).slice(-3)).toEqual(["-t", "4", "a.wav"])
      const dir = yield* tmpdirScoped()
      const bin = yield* fixtures(dir.path, { parecord: `for last; do :; done; : > "$last"; exec /usr/bin/sleep 30` })
      const file = path.join(dir.path, "pa.wav")
      yield* withEnv({ PATH: bin }, () =>
        Effect.gen(function* () {
          expect(LaptopSpeech.recorder()).toBe("parecord")
          // parecord has no duration flag: the slice ends when the recorder is stopped.
          expect(yield* LaptopSpeech.record(file, 0.2)).toBe(file)
        }),
      )
      expect(yield* Effect.promise(() => fs.stat(file).then(() => true, () => false))).toBe(true)
      const none = yield* fixtures(path.join(dir.path, "n"), {})
      expect(yield* withEnv({ PATH: none }, () => LaptopSpeech.record("x.wav", 1).pipe(Effect.flip))).toMatchObject({ message: expect.stringContaining("No microphone recorder") })
    }),
  )

  it.live("transcription needs whisper.cpp and a model, and says which is missing", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const none = yield* fixtures(dir.path, {})
      expect((yield* withEnv({ PATH: none }, () => LaptopSpeech.transcribe("a.wav", "/m").pipe(Effect.flip))).message).toContain("whisper.cpp is not installed")
      const have = yield* fixtures(path.join(dir.path, "h"), { "whisper-cli": "echo hi" })
      expect((yield* withEnv({ PATH: have }, () => LaptopSpeech.transcribe("a.wav", undefined).pipe(Effect.flip))).message).toContain("whisper_model")
    }),
  )

  it.live("speech goes through Piper and a player, falling back to a system synthesiser", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const piper = yield* fixtures(dir.path, { piper: `/usr/bin/cat > "${dir.path}/said.txt"; for a; do last="$a"; done; : > "$last"`, paplay: "true" })
      yield* withEnv({ PATH: piper }, () =>
        Effect.gen(function* () {
          expect(yield* LaptopSpeech.speak("Invoices filed.", "/voices/en.onnx", path.join(dir.path, "out"))).toBe("piper")
        }),
      )
      expect(yield* Effect.promise(() => fs.readFile(path.join(dir.path, "said.txt"), "utf8"))).toBe("Invoices filed.")
      const log = yield* calls(dir.path)
      expect(log).toContain("piper --model /voices/en.onnx --output_file")
      expect(log).toContain("paplay")

      const fallback = yield* fixtures(path.join(dir.path, "f"), { "espeak-ng": "true" })
      yield* withEnv({ PATH: fallback }, () =>
        Effect.gen(function* () {
          expect(yield* LaptopSpeech.speak("Hello", undefined, "x")).toBe("espeak-ng")
        }),
      )
      const silent = yield* fixtures(path.join(dir.path, "s"), {})
      expect((yield* withEnv({ PATH: silent }, () => LaptopSpeech.speak("Hello", undefined, "x").pipe(Effect.flip))).message).toContain("No speech synthesiser")
    }),
  )
})

describe("Phase 7.7: a muted microphone (live-run regression)", () => {
  it.live("is reported instead of recording silence", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const bin = yield* fixtures(dir.path, { arecord: `for last; do :; done; : > "$last"`, pactl: `echo "Mute: yes"` })
      const error = yield* withEnv({ PATH: bin, PULSE_SOURCE: undefined }, () => LaptopSpeech.record(path.join(dir.path, "a.wav"), 1).pipe(Effect.flip))
      expect(error.message).toContain("microphone is muted")
      expect(yield* calls(dir.path)).not.toContain("arecord")
      const live = yield* fixtures(path.join(dir.path, "u"), { arecord: `for last; do :; done; : > "$last"`, pactl: `echo "Mute: no"` })
      yield* withEnv({ PATH: live, PULSE_SOURCE: undefined }, () => LaptopSpeech.record(path.join(dir.path, "b.wav"), 1))
    }),
  )
})

describe("Phase 7.7: choosing a microphone", () => {
  it.live("a named source goes to parecord or ffmpeg, never to arecord", () =>
    Effect.sync(() => {
      expect(LaptopSpeech.recordArgs("parecord", "a.wav", 3, "bluez_input.88")).toContain("--device=bluez_input.88")
      expect(LaptopSpeech.recordArgs("ffmpeg", "a.wav", 3, "bluez_input.88")).toContain("bluez_input.88")
      expect(LaptopSpeech.recordArgs("parecord", "a.wav", 3).some((arg) => arg.startsWith("--device"))).toBe(false)
    }),
  )
})

describe("Phase 7.7: silence is never transcribed (live-run regression)", () => {
  it.live("a silent recording returns no words without asking whisper, which would invent some", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const bin = yield* fixtures(dir.path, { "whisper-cli": `printf '[00:00:00.000 --> 00:00:01.000]   you\\n'` })
      const silent = path.join(dir.path, "silent.wav")
      const loud = path.join(dir.path, "loud.wav")
      yield* Effect.promise(async () => {
        await fs.writeFile(silent, new Uint8Array(44 + 3200))
        await fs.writeFile(loud, loudWav())
      })
      yield* withEnv({ PATH: bin }, () =>
        Effect.gen(function* () {
          expect(yield* LaptopSpeech.transcribe(silent, "/m")).toBe("")
          expect(yield* calls(dir.path)).not.toContain("whisper-cli")
          expect(yield* LaptopSpeech.transcribe(loud, "/m")).toBe("you")
        }),
      )
    }),
  )
})
