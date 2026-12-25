import { spawn, type ChildProcess } from "node:child_process"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { createSignal, onCleanup } from "solid-js"
import { useClient } from "../../context/client"
import { useTheme } from "../../context/theme"
import { useDialog } from "../../ui/dialog"
import { DialogConfirm } from "../../ui/dialog-confirm"
import { useToast } from "../../ui/toast"

const LIMIT_SECONDS = 300
const TRUSTED = { headers: { "x-opencode-client": "tui" } }

/** How this computer records 16 kHz mono WAV until it is told to stop. */
export function recorderCommand(find: (name: string) => string | null, platform: NodeJS.Platform, file: string): readonly [string, ...string[]] | undefined {
  if (platform === "darwin" && find("ffmpeg")) return ["ffmpeg", "-loglevel", "error", "-y", "-f", "avfoundation", "-i", ":default", "-ar", "16000", "-ac", "1", file]
  if (platform !== "linux") return undefined
  if (find("parecord")) return ["parecord", "--file-format=wav", "--rate=16000", "--channels=1", file]
  if (find("pw-record")) return ["pw-record", "--format=s16", "--rate=16000", "--channels=1", file]
  if (find("arecord")) return ["arecord", "-q", "-f", "S16_LE", "-r", "16000", "-c", "1", file]
  if (find("ffmpeg")) return ["ffmpeg", "-loglevel", "error", "-y", "-f", "pulse", "-i", "default", "-ar", "16000", "-ac", "1", file]
  return undefined
}

export function createMicrophone(insert: (text: string) => void) {
  const client = useClient()
  const toast = useToast()
  const dialog = useDialog()
  const [state, setState] = createSignal<"off" | "recording" | "writing">("off")
  const [seconds, setSeconds] = createSignal(0)
  const active: { child?: ChildProcess; folder?: string; timer?: ReturnType<typeof setInterval>; stopped?: Promise<unknown> } = {}

  const release = async () => {
    clearInterval(active.timer)
    if (active.child?.exitCode === null) active.child.kill("SIGINT")
    if (active.folder) await rm(active.folder, { recursive: true, force: true }).catch(() => undefined)
    active.child = undefined
    active.folder = undefined
  }
  const fail = (message: string) => {
    setState("off")
    toast.show({ variant: "warning", message })
    return release()
  }

  const start = async () => {
    const folder = await mkdtemp(path.join(tmpdir(), "opencode-mic-"))
    active.folder = folder
    const command = recorderCommand(Bun.which, process.platform, path.join(folder, "voice.wav"))
    if (!command) return fail("No microphone recorder was found. Install PulseAudio or PipeWire tools, or ffmpeg.")
    const child = spawn(command[0], command.slice(1), { stdio: "ignore" })
    active.child = child
    active.stopped = new Promise((resolve) => {
      child.once("close", resolve)
      child.once("error", resolve)
    })
    child.once("close", () => state() === "recording" && void fail("The recorder stopped. Is a microphone connected?"))
    setSeconds(0)
    setState("recording")
    active.timer = setInterval(() => {
      if (setSeconds((value) => value + 1) >= LIMIT_SECONDS) void finish()
    }, 1000)
  }

  const transcribe = async (audio: string, install: boolean): Promise<string | undefined> => {
    const result = await client.api.experimental.voice.transcribe({ audio, ...(install ? { install } : {}) }, TRUSTED)
    if (!result.missing) return result.text
    if (install) throw new Error("Speech-to-text could not be installed")
    const agreed = await new Promise<boolean>((resolve) =>
      dialog.replace(
        () => (
          <DialogConfirm
            title="Install speech-to-text?"
            message="Your words are turned into text on this computer by whisper.cpp; nothing is sent to a service. It has to be downloaded once."
            label={{ confirm: "Install", cancel: "Not now" }}
            onConfirm={() => resolve(true)}
            onCancel={() => resolve(false)}
          />
        ),
        () => resolve(false),
      ),
    )
    return agreed ? transcribe(audio, true) : undefined
  }

  const finish = async () => {
    if (state() !== "recording") return
    setState("writing")
    clearInterval(active.timer)
    active.child?.kill("SIGINT")
    await active.stopped
    const audio = active.folder ? await readFile(path.join(active.folder, "voice.wav")).catch(() => undefined) : undefined
    await release()
    if (!audio || audio.length <= 44) return fail("Nothing was recorded. Is a microphone connected?")
    const text = await transcribe(audio.toString("base64"), false).catch((error: unknown) => {
      toast.error(error)
      return undefined
    })
    setState("off")
    if (text) return insert(text)
    if (text === "") toast.show({ variant: "warning", message: "Nothing was heard. Is the microphone muted?" })
  }

  onCleanup(() => void release())
  return {
    state,
    seconds,
    toggle: () => void (state() === "off" ? start().catch((error: unknown) => fail(String(error))) : finish()),
  }
}

export function MicrophoneButton(props: { readonly microphone: ReturnType<typeof createMicrophone> }) {
  const theme = useTheme()
  const label = () => {
    if (props.microphone.state() === "writing") return "… writing"
    if (props.microphone.state() === "off") return "○ mic"
    return `● ${Math.floor(props.microphone.seconds() / 60)}:${String(props.microphone.seconds() % 60).padStart(2, "0")} stop`
  }
  return (
    <box
      flexShrink={0}
      onMouseUp={(event) => {
        event.stopPropagation()
        props.microphone.toggle()
      }}
    >
      <text fg={props.microphone.state() === "recording" ? theme.text.feedback.error.base : theme.text.muted} selectable={false}>
        {label()}
      </text>
    </box>
  )
}
