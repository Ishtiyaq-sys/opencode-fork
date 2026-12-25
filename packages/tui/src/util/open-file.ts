import { openPath } from "@opencode/util/open"
import { existsSync } from "fs"
import path from "path"

/** Kinds that a desktop starts instead of showing. A link in a text may name one, so a click only shows where it is. */
const STARTS = /\.(?:desktop|appimage|exe|msi|bat|cmd|com|scr|ps1|vbs|lnk|command|scpt|jar|run)$/i

export const openTarget = (file: string) => (STARTS.test(file) ? path.dirname(file) : file)

/** Opens a file in the program the person's desktop uses for it. */
export const openFile = async (file: string) => {
  if (!existsSync(file)) throw new Error(`There is no file at ${file}`)
  await openPath(openTarget(file))
}

/** The file a link in a text means, or undefined for a web address or an anchor. A line number at the end is left off. */
export const linkedFile = (link: string, directory: string) => {
  if (/^[a-z][a-z0-9+.-]+:/i.test(link) && !link.startsWith("file:")) return undefined
  const plain = link.startsWith("file://") ? new URL(link).pathname : link.split(/[?#]/)[0]!
  const name = /%[0-9a-f]{2}/i.test(plain) ? decodeURIComponent(plain) : plain
  return name ? path.resolve(directory, name.replace(/:\d+(?::\d+)?$/, "")) : undefined
}
