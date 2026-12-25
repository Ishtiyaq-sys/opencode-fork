export * as LaptopSpeech from "./speech.js"

import { spawn } from "child_process"
import { Effect } from "effect"
import { LaptopVision } from "./vision.js"

/**
 * Local speech (`H4`, features #14 and #15): `whisper.cpp` turns microphone audio into text and `Piper` (or a fallback
 * synthesiser) turns text into speech. Everything runs on this machine; no audio goes to a service.
 */

const fail = (message: string) => new LaptopVision.VisionError({ message })

/** The first microphone recorder installed: PipeWire `pw-record`, PulseAudio `parecord`, ALSA `arecord`, or `ffmpeg`. */
export const recorder = () =>
  (["parecord", "pw-record", "arecord", "ffmpeg"] as const).find((name) => LaptopVision.which(name) !== undefined)

/** Arguments that record `seconds` of 16 kHz mono WAV, the format whisper.cpp reads. */
export const recordArgs = (
  tool: "parecord" | "pw-record" | "arecord" | "ffmpeg",
  file: string,
  seconds: number,
  source?: string,
): ReadonlyArray<string> =>
  tool === "parecord"
    ? ["--file-format=wav", "--rate=16000", "--channels=1", ...(source ? [`--device=${source}`] : []), file]
    : tool === "pw-record"
      ? ["--format=s16", "--rate=16000", "--channels=1", ...(source ? [`--target=${source}`] : []), file]
      : tool === "arecord"
        ? ["-q", "-f", "S16_LE", "-r", "16000", "-c", "1", "-d", String(seconds), file]
        : ["-loglevel", "error", "-y", "-f", "pulse", "-i", source ?? "default", "-ar", "16000", "-ac", "1", "-t", String(seconds), file]

/** Records `seconds` of audio to `file`. `parecord` has no duration flag, so it is stopped on a timer. */
/** Whether PipeWire/PulseAudio has the default microphone muted; undefined when that cannot be asked. */
export const micMuted = () =>
  LaptopVision.which("pactl")
    ? LaptopVision.exec("pactl", ["get-source-mute", "@DEFAULT_SOURCE@"]).pipe(
        Effect.map((output) => (/yes/i.test(output) ? true : /no/i.test(output) ? false : undefined)),
        Effect.orElseSucceed(() => undefined),
      )
    : Effect.succeed(undefined)

export const record = (file: string, seconds: number, source?: string) =>
  Effect.gen(function* () {
    // arecord speaks ALSA, not PipeWire source names, so a chosen source needs parecord, pw-record, or ffmpeg.
    const tool = source ? (["parecord", "pw-record", "ffmpeg"] as const).find((name) => LaptopVision.which(name) !== undefined) : recorder()
    if (!tool) return yield* fail("No microphone recorder (parecord, pw-record, arecord or ffmpeg)")
    // A muted source records perfect silence; say so instead of transcribing nothing. Unmuting is the person's call.
    if (!source && !process.env.PULSE_SOURCE && (yield* micMuted()) === true)
      return yield* fail("The microphone is muted in the system sound settings; unmute it to use voice")
    const args = recordArgs(tool, file, seconds, source)
    if (tool !== "parecord" && tool !== "pw-record") return yield* LaptopVision.exec(tool, args).pipe(Effect.as(file))
    yield* Effect.tryPromise({
      try: () =>
        new Promise<void>((resolve, reject) => {
          const child = spawn(tool, [...args], { stdio: ["ignore", "ignore", "pipe"], env: LaptopVision.mergedEnv({}) })
          const timer = setTimeout(() => child.kill("SIGINT"), seconds * 1000)
          child.on("error", (error) => (clearTimeout(timer), reject(error)))
          child.on("close", () => (clearTimeout(timer), resolve()))
        }),
      catch: (error) => fail(String(error)),
    })
    return file
  })

/** whisper.cpp prints `[00:00:00.000 --> 00:00:02.000]  text`, and bracketed markers for silence and noise. */
export const parseWhisper = (output: string) =>
  output
    .split("\n")
    .map((line) => line.replace(/^\s*\[[0-9:.]+\s*-->\s*[0-9:.]+\]\s*/, "").trim())
    .filter((line) => line.length > 0 && !/^[[(].*[\])]$/.test(line))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim()

/** The whisper.cpp binary: `whisper-cli` (current builds), else the older `main`/`whisper-cpp` names. */
export const whisper = () => ["whisper-cli", "whisper-cpp", "whisper"].find((name) => LaptopVision.which(name) !== undefined)

/** The loudest 16-bit sample of a WAV file (header skipped); 0 for a missing or empty file. */
export const peak = (file: string) =>
  Effect.promise(async () => {
    const bytes = await Bun.file(file).bytes().catch(() => new Uint8Array())
    if (bytes.length <= 44) return 0
    const samples = new Int16Array(bytes.buffer, bytes.byteOffset + 44, Math.floor((bytes.length - 44) / 2))
    return samples.reduce((max, value) => Math.max(max, Math.abs(value)), 0)
  })

/** Below this a recording is silence; whisper invents words ("you") for silence, so it is not asked. */
export const SILENCE = 200

export const transcribe = (file: string, model: string | undefined) =>
  Effect.gen(function* () {
    const binary = whisper()
    if (!binary) return yield* fail("whisper.cpp is not installed (whisper-cli)")
    if (!model) return yield* fail("Set experimental.laptop.voice.whisper_model to a whisper.cpp ggml model file")
    if ((yield* peak(file)) < SILENCE) return ""
    return parseWhisper(yield* LaptopVision.exec(binary, ["-m", model, "-f", file, "-nt", "-np", ...(/\.en\b/.test(model) ? [] : ["-l", "auto"])]))
  })

/**
 * Finds the wake phrase in a transcript, ignoring case and punctuation, and returns what was said after it (empty when the
 * phrase was the whole utterance) or undefined when it was not said.
 */
export const afterWakeWord = (transcript: string, phrase: string) => {
  const norm = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}\s]+/gu, " ").replace(/\s+/g, " ").trim()
  const spoken = norm(transcript)
  const wake = norm(phrase)
  if (wake === "") return undefined
  const at = spoken.indexOf(wake)
  return at < 0 ? undefined : spoken.slice(at + wake.length).trim()
}

/** One or two short sentences for a spoken confirmation; long answers are summarised by their opening. */
export const spokenSummary = (text: string, limit = 280) => {
  const flat = text.replace(/```[\s\S]*?```/g, " (code omitted) ").replace(/[*_`#>]/g, "").replace(/\s+/g, " ").trim().slice(0, 4_000)
  const sentences = flat.match(/[^.!?]+[.!?]+/g) ?? [flat]
  return sentences.slice(0, 2).map((sentence) => sentence.trim()).join(" ").slice(0, limit)
}

const player = () => ["pw-play", "paplay", "aplay", "ffplay"].find((name) => LaptopVision.which(name) !== undefined)

/** Speaks text: Piper into a WAV and then a player, or a system synthesiser when Piper or its voice is missing. */
export const speak = (text: string, voice: string | undefined, scratch: string) =>
  Effect.gen(function* () {
    if (LaptopVision.which("piper") && voice) {
      const player_ = player()
      if (!player_) return yield* fail("No audio player (pw-play, paplay, aplay or ffplay)")
      const wav = `${scratch}.wav`
      yield* Effect.tryPromise({
        try: () =>
          new Promise<void>((resolve, reject) => {
            const child = spawn("piper", ["--model", voice, "--output_file", wav], { stdio: ["pipe", "ignore", "pipe"] })
            child.on("error", reject)
            child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`piper exited ${code}`))))
            child.stdin?.end(text)
          }),
        catch: (error) => fail(String(error)),
      })
      return yield* LaptopVision.exec(player_, player_ === "ffplay" ? ["-nodisp", "-autoexit", "-loglevel", "quiet", wav] : [wav]).pipe(Effect.as("piper"))
    }
    if (LaptopVision.which("espeak-ng")) return yield* LaptopVision.exec("espeak-ng", ["--", text]).pipe(Effect.as("espeak-ng"))
    if (LaptopVision.which("spd-say")) return yield* LaptopVision.exec("spd-say", ["--", text]).pipe(Effect.as("spd-say"))
    return yield* fail("No speech synthesiser (piper with a voice, espeak-ng or spd-say)")
  })
