import { describe, expect, test } from "bun:test"
import { CodeModeInputBlocks } from "@opencode/core/codemode/input-blocks"

describe("CodeModeInputBlocks.explain", () => {
  const parsed = CodeModeInputBlocks.parse(["// @input: script <<'EOF'", "cat <<EOF", "EOF", "echo done", "EOF"].join("\n"))
  if (!parsed.ok) throw new Error("expected the blocks to parse")
  const hint =
    "Line 5 equals the tag of the input block opened at line 1; if the block ended early before line 5, pick a tag the text doesn't contain."

  test("puts the hint before the stack line a syntax error ends with", () => {
    expect(
      CodeModeInputBlocks.explain(parsed, {
        kind: "ParseError",
        message: "SyntaxError: Unexpected token. Code must be plain JavaScript written as a program body.\n    at <program>:4:6",
        location: { line: 4, column: 6 },
      }).message,
    ).toBe(
      `SyntaxError: Unexpected token. Code must be plain JavaScript written as a program body. ${hint}\n    at <program>:4:6`,
    )
  })

  test("appends the hint to a message with no stack line", () => {
    expect(CodeModeInputBlocks.explain(parsed, { kind: "ParseError", message: "SyntaxError: Unexpected token" }).message).toBe(
      `SyntaxError: Unexpected token. ${hint}`,
    )
  })
})

describe("CodeModeInputBlocks.parse of a key that lost its opening quote", () => {
  const code = (source: string) => {
    const parsed = CodeModeInputBlocks.parse(source)
    return parsed.ok ? parsed.code : undefined
  }

  test("repairs the program a model really sent", () => {
    expect(code('return await tools.shell({command": "ls -la | sed -n \'1,40p\'", workdir": "/home"});')).toBe('return await tools.shell({"command": "ls -la | sed -n \'1,40p\'", "workdir": "/home"});')
  })

  test("leaves a program that parses, and one the repair does not save, as they are", () => {
    const fine = 'return tools.write({ path: "a.json", content: "{a\\": 1}" })'
    expect(code(fine)).toBe(fine)
    expect(code('return f({a": 1}')).toBe('return f({a": 1}')
  })
})
