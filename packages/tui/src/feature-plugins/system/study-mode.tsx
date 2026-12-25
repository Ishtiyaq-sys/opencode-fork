import { Plugin } from "@opencode/plugin/tui"
import { useToast } from "../../ui/toast"

const id = "opencode.study-mode"

export const KEY = "study-mode"

/** The artifact's learn mode, as one instruction for the session: it changes how the model works with you, adds no tool, and lasts until you switch it off. */
export const INSTRUCTION = [
  "Study mode is on. The person is learning, so teach while you work instead of only delivering.",
  "Before any edit, state the plan and why, and ask what they expect it to do. Wait for their guess before you continue.",
  "Before running a test or command, ask what they expect it to print, then compare it with the real output.",
  "For an exercise or a bug they are working on, give help in steps: a nudge first, then a hint, then a partial answer, and the full answer only when they ask for it.",
  "After a change they accept, ask three short questions about it that the diff itself can answer, and check their answers against the diff.",
  "If the project has scripts/learn.ts, save each of those questions with `bun scripts/learn.ts add \"<question>\" \"<answer>\"` so it comes back for review, and offer `bun scripts/learn.ts drill <dir> \"<test command>\"` when they want practice finding a bug.",
  "If they say a file is theirs to write, explain and review it but do not write the code.",
].join("\n")

type Toast = { show: (options: { variant: "info"; message: string; duration: number }) => void; error: (error: Error) => void }

/** Switches study mode on or off for the open session and says which it did. */
export async function toggleStudy(context: Plugin.Context, toast: Toast) {
  const route = context.ui.router.current()
  if (route.type !== "session") return toast.error(new Error("Open a session to switch study mode"))
  const client = context.client.experimental.session.instructions.entry
  try {
    const entries = await client.list({ sessionID: route.sessionID })
    if (entries.some((entry) => entry.key === KEY)) {
      await client.remove({ sessionID: route.sessionID, key: KEY })
      return toast.show({ variant: "info", message: "Study mode off for this session", duration: 3000 })
    }
    await client.put({ sessionID: route.sessionID, key: KEY, value: INSTRUCTION })
    return toast.show({ variant: "info", message: "Study mode on for this session. /study again to turn it off", duration: 3000 })
  } catch (error) {
    return toast.error(error instanceof Error ? error : new Error(String(error)))
  }
}

function Commands(props: { context: Plugin.Context }) {
  const toast = useToast()
  props.context.keymap.layer(() => ({
    mode: "global",
    commands: [
      {
        id: "study.toggle",
        title: "Study mode (teach while you work)",
        group: "System",
        slash: { name: "study" },
        palette: true,
        run() {
          void toggleStudy(props.context, toast)
        },
      },
    ],
  }))
  return null
}

export default Plugin.define({
  id,
  setup(context) {
    context.ui.slot({ append: "app", render: () => <Commands context={context} /> })
  },
})
