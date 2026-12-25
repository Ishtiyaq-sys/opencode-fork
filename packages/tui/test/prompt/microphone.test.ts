import { expect, test } from "bun:test"
import { recorderCommand } from "../../src/component/prompt/microphone"
import { skillTitle } from "../../src/feature-plugins/system/skill-pool"

test("the microphone uses the first recorder the computer has, at the rate whisper reads", () => {
  const has = (...names: string[]) => (name: string) => (names.includes(name) ? `/bin/${name}` : null)
  expect(recorderCommand(has("arecord", "pw-record"), "linux", "/t/v.wav")?.[0]).toBe("pw-record")
  expect(recorderCommand(has("ffmpeg"), "linux", "/t/v.wav")).toEqual(["ffmpeg", "-loglevel", "error", "-y", "-f", "pulse", "-i", "default", "-ar", "16000", "-ac", "1", "/t/v.wav"])
  expect(recorderCommand(has("ffmpeg"), "darwin", "/t/v.wav")).toContain("avfoundation")
  expect(recorderCommand(has(), "linux", "/t/v.wav")).toBeUndefined()
  expect(recorderCommand(has("ffmpeg"), "win32", "/t/v.wav")).toBeUndefined()
})

test("a skill listed under a hash is shown by its folder's name", () => {
  const hash = "09e73d862eb05ab34134e59f98533c0916725a002924a35a78bb8ea9a87e64e7"
  expect(skillTitle({ name: hash, source: `/data/skills/pool/graphify/${hash}` })).toBe("graphify")
  expect(skillTitle({ name: "tidy", source: "/x/tidy" })).toBe("tidy")
})
