import { expect, test } from "bun:test"
import { describeTerminal, detectTerminal } from "../src/util/terminal-capability"

const size = { columns: 120, rows: 40 }

test("TERM=xterm-256color without COLORTERM is 256 colours", () => {
  expect(detectTerminal({ TERM: "xterm-256color" }, size)).toMatchObject({ color: "256", ssh: false, tiny: false })
})

test("COLORTERM=truecolor is 24-bit, with or without a multiplexer", () => {
  expect(detectTerminal({ TERM: "xterm-256color", COLORTERM: "truecolor" }, size).color).toBe("truecolor")
  expect(detectTerminal({ TERM: "tmux-256color", TMUX: "/tmp/tmux-1000/default,1,0", COLORTERM: "24bit" }, size)).toMatchObject({
    color: "truecolor",
    multiplexer: "tmux",
  })
  expect(detectTerminal({ TERM: "screen", STY: "1.pts" }, size)).toMatchObject({ color: "ascii", multiplexer: "screen" })
})

test("a dumb terminal, an unset TERM or NO_COLOR is text only", () => {
  expect(detectTerminal({ TERM: "dumb" }, size).color).toBe("ascii")
  expect(detectTerminal({}, size).color).toBe("ascii")
  expect(detectTerminal({ TERM: "xterm-256color", COLORTERM: "truecolor", NO_COLOR: "1" }, size).color).toBe("ascii")
})

test("SSH and a terminal under 24×9 are reported", () => {
  const found = detectTerminal({ TERM: "xterm-256color", SSH_CONNECTION: "1 2 3 4" }, { columns: 23, rows: 8 })
  expect(found).toMatchObject({ ssh: true, tiny: true })
  expect(describeTerminal(found)).toBe("256 colours, over SSH, 23×8")
})

test("a Linux text console and other named terminals have the basic 16 colours, so the bot is still drawn", () => {
  expect(detectTerminal({ TERM: "linux" }, size).color).toBe("16")
  expect(detectTerminal({ TERM: "xterm" }, size).color).toBe("16")
  expect(describeTerminal(detectTerminal({ TERM: "linux" }, size))).toBe("16 colours, 120×40")
})
