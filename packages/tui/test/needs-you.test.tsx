/** @jsxImportSource @opentui/solid */
import { expect, test } from "bun:test"
import { testRender } from "@opentui/solid"
import { ConfigProvider } from "../src/config"
import { ThemeProvider, useTheme } from "../src/context/theme"
import { NeedsYouCard, type Ask } from "../src/feature-plugins/system/needs-you"
import { emptyThemeSource } from "./fixture/fixture"
import { createTuiResolvedConfig } from "./fixture/tui-runtime"

const permission: Ask = {
  id: "per_1",
  sessionID: "ses_a",
  kind: "permission",
  question: "bash git push",
  consequence: "Lets the session run bash on git push",
  choices: [
    { id: "once", label: "Allow once" },
    { id: "always", label: "Always allow" },
    { id: "reject", label: "Deny" },
  ],
  since: 1,
}
const form: Ask = { id: "frm_1", sessionID: "global", kind: "form", question: "docs server is asking", choices: [], since: 2 }

function Card(props: { asks: Ask[]; details?: boolean; onAnswer?: (ask: Ask, choice: string) => void }) {
  const theme = useTheme()
  return <NeedsYouCard theme={theme} asks={props.asks} details={props.details} onAnswer={props.onAnswer ?? (() => {})} />
}

const render = (card: () => ReturnType<typeof Card>) =>
  testRender(
    () => (
      <ConfigProvider config={createTuiResolvedConfig()}>
        <ThemeProvider mode="dark" source={emptyThemeSource}>
          {card()}
        </ThemeProvider>
      </ConfigProvider>
    ),
    { width: 100, height: 8 },
  )

test("the card shows the oldest question with ✓ = ✗ ? and counts the others", async () => {
  const app = await render(() => <Card asks={[permission, form]} />)
  try {
    await app.renderOnce()
    const frame = app.captureCharFrame()
    expect(frame).toContain("Needs you")
    expect(frame).toContain("bash git push")
    expect(frame).toContain("(+1 more)")
    expect(frame).toContain("✓ Allow once")
    expect(frame).toContain("= Always allow")
    expect(frame).toContain("✗ Deny")
    expect(frame).not.toContain("Lets the session run")
  } finally {
    app.renderer.destroy()
  }
})

test("? shows what answering would do", async () => {
  const app = await render(() => <Card asks={[permission]} details />)
  try {
    await app.renderOnce()
    expect(app.captureCharFrame()).toContain("Lets the session run bash on git push")
  } finally {
    app.renderer.destroy()
  }
})

test("a form is answered in its own form, not with buttons", async () => {
  const app = await render(() => <Card asks={[form]} />)
  try {
    await app.renderOnce()
    expect(app.captureCharFrame()).toContain("Answer it in the form on its session.")
    expect(app.captureCharFrame()).not.toContain("✓")
  } finally {
    app.renderer.destroy()
  }
})

test("with nothing waiting the card draws nothing", async () => {
  const app = await render(() => <Card asks={[]} />)
  try {
    await app.renderOnce()
    expect(app.captureCharFrame().trim()).toBe("")
  } finally {
    app.renderer.destroy()
  }
})
