import { afterEach, expect, setSystemTime, test } from "bun:test"
import { createTuiAttention } from "../../src/attention"
import { formatTabTitle, osc94Progress, shouldPlaySound } from "../../src/ui/motion-polish"

test("U19 sound gate, tab title, and OSC 9;4 progress obey Disable animations", () => {
  expect(shouldPlaySound({ animations: true, attention: { sound: true } })).toBe(true)
  expect(shouldPlaySound({ animations: false, attention: { sound: true } })).toBe(false)
  expect(shouldPlaySound({ animations: true, attention: { sound: false } })).toBe(false)

  expect(formatTabTitle({ state: "running", title: "Fix auth" })).toBe("▪ OC | Fix auth")
  expect(formatTabTitle({ state: "idle", title: "Fix auth" })).toBe("OC | Fix auth")

  expect(osc94Progress("indeterminate", undefined, { TERM_PROGRAM: "ghostty" })).toBe("\x1b]9;4;3;0\x07")
  expect(osc94Progress("clear", undefined, { TERM_PROGRAM: "ghostty" })).toBe("\x1b]9;4;0;0\x07")
  expect(osc94Progress("indeterminate", undefined, { TERM: "dumb" })).toBe("")
})

test("createTuiAttention suppresses sound when animations are disabled", async () => {
  let played = 0
  const attention = createTuiAttention({
    renderer: {
      isDestroyed: false,
      on: () => {},
      off: () => {},
      triggerNotification: () => false,
    },
    config: {
      animations: false,
      attention: {
        sound: true,
        volume: 0.5,
        notifications: false,
        sound_pack: "default",
        sounds: {},
      },
    },
    audio: {
      loadSoundFile: async () => 1,
      play: () => {
        played += 1
        return 1
      },
    },
  })

  try {
    const res = await attention.notify({ message: "Done", sound: true })
    expect(res.sound).toBe(false)
    expect(played).toBe(0)
  } finally {
    attention.dispose()
  }
})

afterEach(() => {
  setSystemTime()
})

test("quiet hours hold back notifications and sounds, overnight, and end on time", async () => {
  const shown: string[] = []
  const attention = createTuiAttention({
    renderer: {
      isDestroyed: false,
      on: () => {},
      off: () => {},
      triggerNotification: (message) => {
        shown.push(message)
        return true
      },
    },
    config: {
      attention: {
        sound: false,
        volume: 0.5,
        notifications: true,
        sound_pack: "default",
        sounds: {},
        quiet_hours: { start: "22:00", end: "07:00" },
      },
    },
  })
  const notify = (message: string) => attention.notify({ message, notification: { when: "always" } })

  setSystemTime(new Date(2026, 11, 22, 23, 30))
  expect(await notify("late")).toMatchObject({ ok: false, skipped: "quiet_hours" })
  setSystemTime(new Date(2026, 11, 23, 6, 59))
  expect(await notify("early")).toMatchObject({ skipped: "quiet_hours" })
  setSystemTime(new Date(2026, 11, 23, 7, 0))
  expect(await notify("morning")).toMatchObject({ ok: true, notification: true })
  expect(shown).toEqual(["morning"])
  attention.dispose()
})
