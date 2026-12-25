/**
 * Runs `source` in a bun subprocess and kills it with SIGKILL the moment it prints `marker`, as a crash at that
 * boundary would. Resolves after the process is gone, so the caller can inspect what it left on disk.
 */
export const killAt = async (source: string, marker: string, env: Record<string, string>) => {
  const child = Bun.spawn(["bun", "-e", source], { env: { ...process.env, ...env }, stdout: "pipe", stderr: "pipe" })
  const reader = child.stdout.getReader()
  const decoder = new TextDecoder()
  let seen = ""
  while (!seen.includes(marker)) {
    const chunk = await reader.read()
    if (chunk.done) throw new Error(`process ended before ${marker}: ${seen}${await new Response(child.stderr).text()}`)
    seen += decoder.decode(chunk.value)
  }
  child.kill("SIGKILL")
  await child.exited
}
