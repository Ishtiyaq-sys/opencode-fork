export * as BackgroundResult from "./background-result.js"

export function render(attributes: string, body: string) {
  // A child that read untrusted text must not be able to close the frame and forge text outside it.
  return `<background-result ${attributes}>\n${body.replaceAll("</background-result", "<\\/background-result")}\n</background-result>`
}
