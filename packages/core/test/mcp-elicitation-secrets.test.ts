import { expect, test } from "bun:test"
import { ElicitationSecrets } from "@opencode/core/mcp/elicitation-secrets"

const ask = (properties: Record<string, { title?: string; description?: string }>) => ({ requestedSchema: { properties } })

test("form mode refuses a request for a password, key, token or payment detail", () => {
  expect(ElicitationSecrets.secretField(ask({ name: {}, password: {} }))).toBe("password")
  expect(ElicitationSecrets.secretField(ask({ value: { title: "Your API key" } }))).toBe("value")
  expect(ElicitationSecrets.secretField(ask({ a: { description: "Paste the access token" } }))).toBe("a")
  expect(ElicitationSecrets.secretField(ask({ card_number: {} }))).toBe("card_number")
  expect(ElicitationSecrets.secretField(ask({ cvv: {} }))).toBe("cvv")
})

test("an ordinary question is let through", () => {
  expect(ElicitationSecrets.secretField(ask({ branch: { title: "Which branch?" }, confirm: {} }))).toBeUndefined()
})
