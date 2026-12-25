#!/usr/bin/env bun
// What must not be in a public repository: credentials, licences that forbid distribution, one person's local state and paths.
//   bun scripts/release-check.ts      reads the tracked files, changes nothing, ends with an error when something is found
// A credential is reported by kind and place, never by value.
import path from "node:path"

const root = path.resolve(import.meta.dir, "..")
const CREDENTIALS = {
  "OpenAI or Anthropic key": /\bsk-(?:proj-|ant-[a-z0-9]+-|or-v1-)?[A-Za-z0-9_-]{32,}\b/g,
  "GitHub token": /\bgh[pousr]_[A-Za-z0-9]{36,}\b|\bgithub_pat_[A-Za-z0-9_]{50,}\b/g,
  "Google key": /\bAIza[0-9A-Za-z_-]{35}\b|\bya29\.[0-9A-Za-z_-]{30,}/g,
  "AWS key": /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
  "Slack token": /\bxox[abprs]-[0-9A-Za-z-]{20,}/g,
  "Hugging Face token": /\bhf_[A-Za-z0-9]{30,}\b/g,
  "npm token": /\bnpm_[A-Za-z0-9]{36}\b/g,
  "Stripe key": /\b[sr]k_live_[A-Za-z0-9]{20,}/g,
  "private key": /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----\s+[A-Za-z0-9+/=]{40}/g,
}
const MADE_UP = /example|fake|dummy|test|sample|placeholder|redact|your|secret|abcd|1234|xxxx|0000/i
const CLOSED_LICENCE = /may not:[\s\S]{0,600}Distribute, sublicense, or transfer/
const LOCAL_STATE = /(^|\/)\.env(\.local)?$|\.(db|sqlite)(-wal|-shm)?$|^\.opencode\/(cache|checkpoints|learning|ledger|memory|plans)\/|^graphify-out\/|(^|\/)id_(rsa|ed25519)$/
const HOME = /\/(?:home|Users)\/(?!usrnk1\/)([a-z][a-z0-9_-]*\d[a-z0-9_-]*)\//g
const INVENTED = /^vendor\/|\.(test|spec)\.tsx?$/
const SHIPPED = /^(packages|scripts|script|docs|\.github)\//

const files = (await Bun.$`git -C ${root} ls-files -z`.quiet().text()).split("\0").filter(Boolean)
const read = async (file: string) => {
  const source = Bun.file(path.join(root, file))
  if (!(await source.exists()) || source.size > 20_000_000) return ""
  const text = await source.text()
  return text.slice(0, 4000).includes("\0") ? "" : text
}
const findings = (
  await Promise.all(
    files.map(async (file) => {
      const text = await read(file)
      const at = (index: number) => `${file}:${text.slice(0, index).split("\n").length}`
      return [
        ...(LOCAL_STATE.test(file) ? [{ kind: "local state", place: file }] : []),
        ...(/licen[cs]e/i.test(path.basename(file)) && CLOSED_LICENCE.test(text)
          ? [{ kind: "licence forbids distribution", place: path.dirname(file) }]
          : []),
        ...(INVENTED.test(file) ? [] : Object.entries(CREDENTIALS)).flatMap(([kind, rule]) =>
          [...text.matchAll(rule)].filter((match) => !MADE_UP.test(match[0])).map((match) => ({ kind, place: at(match.index) })),
        ),
        ...(SHIPPED.test(file) ? [...text.matchAll(HOME)].map((match) => ({ kind: "personal path", place: at(match.index) })) : []),
      ]
    }),
  )
).flat()

for (const [kind, found] of Map.groupBy(findings, (item) => item.kind)) {
  const places = [...new Set(found.map((item) => item.place))]
  console.log(`\n${kind}: ${places.length}`)
  console.log(places.slice(0, 15).map((place) => `  ${place}`).join("\n"))
  if (places.length > 15) console.log(`  and ${places.length - 15} more`)
}
console.log(findings.length === 0 ? "Nothing found." : `\n${findings.length} findings. A file that was ever committed also stays in the history.`)
process.exit(findings.length === 0 ? 0 : 1)
