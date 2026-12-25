import { PluginHooks } from "@opencode/core/plugin/hooks"
import { WorkHabitsPlugin } from "@opencode/core/plugin/work-habits"
import { Model } from "@opencode/core/model"
import { Effect } from "effect"
import { expect, test } from "bun:test"
import { testEffect } from "../lib/effect"
import { makePluginTestLayer } from "./fixture"
import { host } from "./host"

const it = testEffect(makePluginTestLayer())

it.effect("a call that brings back what it brought before says so, and a changed result does not", () =>
  Effect.gen(function* () {
    const hooks = yield* PluginHooks.Service
    yield* WorkHabitsPlugin.Plugin.effect(
      host({
        tool: { hook: ((name: "execute.after" | "execute.before", callback: never) => hooks.register("tool", name, callback)) as never } as never,
        session: { hook: ((name: "context", callback: never) => hooks.register("session", name, callback)) as never } as never,
      }),
    )
    const run = (text: string, options: { tool?: string; session?: string; codemode?: boolean } = {}) =>
      hooks
        .trigger("tool", "execute.after", { tool: options.tool ?? "execute", codemode: options.codemode ?? false, sessionID: options.session ?? "ses_a", agent: "build", messageID: "msg", id: "call", input: { code: "ls" }, status: "completed", result: { content: [{ type: "text", text }] } } as never)
        .pipe(Effect.map((event) => JSON.stringify(event).includes("same result as before")))
    expect(yield* run('{"wallTimeSeconds":0.01,"output":"a b"}')).toBe(false)
    expect(yield* run('{"wallTimeSeconds":0.93,"output":"a b"}')).toBe(true)
    expect(yield* run('{"wallTimeSeconds":0.01,"output":"a b c"}')).toBe(false)
    expect(yield* run('{"wallTimeSeconds":0.01,"output":"a b c"}', { session: "ses_b" })).toBe(false)
    expect(yield* run("same", { tool: "laptop_verify" })).toBe(false)
    expect(yield* run("same", { tool: "laptop_verify" })).toBe(false)
    expect(yield* run("inner", { tool: "shell", codemode: true })).toBe(false)
    expect(yield* run("inner", { tool: "shell", codemode: true })).toBe(false)
  }),
)

test("what went wrong is told apart from what differs between tries, and a failing test is no wrong way", () => {
  const same = ["error: Cannot find module '/a/b.ts' from line 12", "error: Cannot find module '/x/y.ts' from line 9"].map(WorkHabitsPlugin.trouble)
  expect(same[0]).toBeDefined()
  expect(same[0]).toBe(same[1])
  expect(["all fine\n0 errors", "(fail) adds > rejects\nerror: expect(received).toBe(expected)", "42 files"].map(WorkHabitsPlugin.trouble)).toEqual([undefined, undefined, undefined])
})

it.effect("three different tries that end in one error are told to change the way, and reading a file about errors is not a try", () =>
  Effect.gen(function* () {
    const hooks = yield* PluginHooks.Service
    yield* WorkHabitsPlugin.Plugin.effect(
      host({
        tool: { hook: ((name: "execute.after" | "execute.before", callback: never) => hooks.register("tool", name, callback)) as never } as never,
        session: { hook: ((name: "context", callback: never) => hooks.register("session", name, callback)) as never } as never,
      }),
    )
    const run = (code: string, exitCode: number, output: string) =>
      hooks
        .trigger("tool", "execute.after", { tool: "execute", codemode: false, sessionID: "ses_stuck", agent: "build", messageID: "msg", id: "call", input: { code }, status: "completed", result: { content: [{ type: "text", text: JSON.stringify({ exitCode, output }) }] } } as never)
        .pipe(Effect.map((event) => JSON.stringify(event).includes("different tries in a row")))
    expect(yield* run("a", 1, "error: port 3000 refused")).toBe(false)
    expect(yield* run("read", 0, "error: port 3000 refused")).toBe(false)
    expect(yield* run("b", 1, "error: port 4000 refused")).toBe(false)
    expect(yield* run("c", 1, "error: port 5000 refused")).toBe(true)
    expect(yield* run("d", 1, "error: port 6000 refused")).toBe(false)
  }),
)

test("a find over the whole disk or home is sent another way; one in a folder or with a depth runs", () => {
  const whole = ["find / -name chats.jsonl 2>/dev/null | head", "cd x && find ~ -iname '*site*'", 'find "$HOME" -name a', "find /home/me -type d", "ls; find /home/me/ -name b"]
  const fine = ["find . -name a", "find ~/Documents/app -name a", "find / -maxdepth 2 -name etc", "find /home/me/project -name a", "grep find / x", "echo find"]
  expect(whole.map(WorkHabitsPlugin.walksEverything)).toEqual(whole.map(() => true))
  expect(fine.slice(0, 4).map(WorkHabitsPlugin.walksEverything)).toEqual([false, false, false, false])
})

test("a stuck model gets a second opinion only from a stronger model the person chose", () => {
  const haiku = { providerID: "a", id: "haiku" }
  const usual = { providerID: "b", id: "gpt" }
  const frontier = Model.Ref.parse("a/opus")
  expect(WorkHabitsPlugin.stronger(haiku, undefined, usual)).toEqual(usual)
  expect(WorkHabitsPlugin.stronger(haiku, frontier, usual)).toEqual(frontier)
  expect(WorkHabitsPlugin.stronger(usual, undefined, usual)).toBeUndefined()
  expect(WorkHabitsPlugin.stronger(frontier, frontier, usual)).toBeUndefined()
  expect(WorkHabitsPlugin.stronger(haiku, undefined, undefined)).toBeUndefined()
  const asked = WorkHabitsPlugin.consultation("start the server", [{ call: "bun a", said: "error: refused" }, { call: "bun b", said: "x".repeat(9_000) }])
  expect(asked).toContain("start the server")
  expect(asked).toContain('<try number="2">')
  expect(asked.length).toBeLessThan(5_000)
})
