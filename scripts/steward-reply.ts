// The steward's only way to answer on a pull request: one ask, one send, one receipt (CH-44).
// Run: bun scripts/steward-reply.ts <pr> "<text>" [--repo owner/name] [--yes]
// The comment carries a hidden key made from its hash, so a retry finds it instead of posting twice, and the stored comment
// is read back and must hold the same text. Without --yes it asks on the terminal first.
import { ExternalSend } from "../packages/core/src/external-send.ts"

const args = process.argv.slice(2).filter((arg) => arg !== "--yes")
const yes = process.argv.includes("--yes")
const repoAt = args.indexOf("--repo")
const repo = repoAt >= 0 ? args.splice(repoAt, 2)[1] : undefined
const [pr, text] = args
if (!pr || !/^\d+$/.test(pr) || !text?.trim()) {
  console.error('usage: bun scripts/steward-reply.ts <pr> "<text>" [--repo owner/name] [--yes]')
  process.exit(2)
}
const base = repo ? ["--repo", repo] : []
const gh = (...argv: string[]) => {
  const out = Bun.spawnSync(["gh", ...argv], { stdout: "pipe", stderr: "pipe" })
  if (out.exitCode !== 0) throw new Error(`gh ${argv[0]} ${argv[1]} failed: ${out.stderr.toString().trim()}`)
  return out.stdout.toString()
}
const marker = (key: string) => `<!-- ${key} -->`
const comments = () => (JSON.parse(gh("pr", "view", pr, ...base, "--json", "comments")) as { comments: Array<{ id: string; body: string }> }).comments

const result = await ExternalSend.promise({
    payload: { pr: Number(pr), repo: repo ?? null, text },
    ask: ({ payload, hash }) =>
      (async () => {
        console.log(`Reply on PR #${pr}${repo ? ` (${repo})` : ""}, payload ${hash.slice(0, 12)}:\n${text}`)
        if (yes) return
        process.stdout.write("Send it? [y/N] ")
        const answer = await new Promise<string>((resolve) => process.stdin.once("data", (data) => resolve(String(data).trim().toLowerCase())))
        if (answer !== "y") throw new Error("Not sent: declined")
      })(),
    send: async (key) =>
      {
        // A retry of the same payload finds the comment it already posted.
        const existing = comments().find((comment) => comment.body.includes(marker(key)))
        if (existing) return existing.id
        gh("pr", "comment", pr, ...base, "--body", `${text}\n\n${marker(key)}`)
        const posted = comments().find((comment) => comment.body.includes(marker(key)))
        if (!posted) throw new Error("The comment was posted but cannot be found on the pull request")
        return posted.id
      },
    receipt: async (id) =>
      {
        const stored = comments().find((comment) => comment.id === id)
        if (!stored) throw new Error(`Comment ${id} is not on the pull request`)
        return ExternalSend.hash({ pr: Number(pr), repo: repo ?? null, text: stored.body.replace(/\n\n<!-- send_[0-9a-f]+ -->\s*$/, "") })
      },
}).catch((error: Error) => {
  console.error(error.message)
  process.exit(1)
})
console.log(`Sent (comment ${result.remoteID}, payload ${result.hash.slice(0, 12)}).`)
