export * as GroupedPreview from "./grouped-preview.js"

import { ExternalSend } from "./external-send.js"

/**
 * One card for a group of related actions (`CH-65`), such as the files, commit message, branch and pull request text of a
 * ship. The person decides once, and the hash of the whole payload is shown so what was approved can be matched with
 * what is done afterwards.
 */
export interface Section {
  readonly heading: string
  readonly lines: ReadonlyArray<string>
}

export const hash = (title: string, sections: ReadonlyArray<Section>) =>
  ExternalSend.hash({ title, sections: sections.map((section) => ({ heading: section.heading, lines: [...section.lines] })) })

/** What the permission ask carries so a client can draw the card without knowing which tool asked. */
export const metadata = (title: string, sections: ReadonlyArray<Section>) => ({
  preview: { title, sections, hash: hash(title, sections) },
})
