export * as FileKnown from "./file-known.js"

// What the harness last read or wrote of each file, as a hash of its decoded text. A later whole-file write is
// refused when the file no longer matches, so another process or mission's change is not silently overwritten.
// shortcut: keyed by absolute path only (not by machine) and partial reads are not tracked; upgrade if remote
// machines with equal paths or paged reads need protection.
const known = new Map<string, string>()
const MAX_ENTRIES = 2000

const digest = (text: string) => Bun.hash(text).toString()

export const remember = (file: string, text: string) => {
  known.delete(file)
  known.set(file, digest(text))
  if (known.size > MAX_ENTRIES) known.delete(known.keys().next().value!)
}

/** True when the harness knows this file's earlier text and `current` differs from it. */
export const changed = (file: string, current: string) => {
  const hash = known.get(file)
  return hash !== undefined && hash !== digest(current)
}

// Lines such as "// ... rest unchanged" or "/* existing code */" that a model writes instead of the real content.
const ELISION =
  /(?:\.{3}|…)\s*(?:rest|remaining|existing|unchanged|same|previous|other)\b|\b(?:rest|remainder) of (?:the )?(?:file|code|function|class|content)\b[^\n]*\b(?:unchanged|same|here)\b/i

/** True when `next` carries an elision marker that `current` does not. */
export const addsElision = (current: string, next: string) => ELISION.test(next) && !ELISION.test(current)
