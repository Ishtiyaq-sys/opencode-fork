// A minimal language server for tests: reports an error on every line of a document that contains BAD.
export {}
const crashOn = process.argv.find((arg) => arg.startsWith("--crash-on="))?.slice("--crash-on=".length)
const starts = process.argv.find((arg) => arg.startsWith("--starts="))?.slice("--starts=".length)
if (starts) (await import("fs")).appendFileSync(starts, ".")
let buffer = Buffer.alloc(0)
const send = (message: unknown) => {
  const body = JSON.stringify(message)
  process.stdout.write(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`)
}
const publish = (uri: string, text: string) =>
  send({
    jsonrpc: "2.0",
    method: "textDocument/publishDiagnostics",
    params: {
      uri,
      diagnostics: text
        .split("\n")
        .flatMap((line, index) =>
          line.includes("BAD") ? [{ severity: 1, message: "found BAD", range: { start: { line: index, character: line.indexOf("BAD") }, end: { line: index, character: 0 } } }] : [],
        ),
    },
  })
for await (const chunk of Bun.stdin.stream()) {
  buffer = Buffer.concat([buffer, chunk])
  while (true) {
    const end = buffer.indexOf("\r\n\r\n")
    if (end === -1) break
    const length = Number(/Content-Length: *(\d+)/i.exec(buffer.subarray(0, end).toString())![1])
    if (buffer.length < end + 4 + length) break
    const message = JSON.parse(buffer.subarray(end + 4, end + 4 + length).toString())
    buffer = buffer.subarray(end + 4 + length)
    if (crashOn && message.params?.textDocument?.text?.includes(crashOn)) process.exit(1)
    if (message.method === "initialize") send({ jsonrpc: "2.0", id: message.id, result: { capabilities: {} } })
    if (message.method === "textDocument/didOpen") publish(message.params.textDocument.uri, message.params.textDocument.text)
    if (message.method === "textDocument/didChange") publish(message.params.textDocument.uri, message.params.contentChanges[0].text)
  }
}
