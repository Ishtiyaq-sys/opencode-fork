/**
 * The opencode lettering, with this fork on it: the stem of the d grows into one. "_", "^" and "~" are the shade inside a
 * letter; "F" and "f" are a whole and a lower half cell of the fork, and "'" is where it meets the letter.
 */
export const logo = {
  left: ["                   ", "                   ", "                   ", "█▀▀█ █▀▀█ █▀▀█ █▀▀▄", "█__█ █__█ █^^^ █__█", "▀▀▀▀ █▀▀▀ ▀▀▀▀ ▀~~▀"],
  right: ["           F F F   ", "           FfFfF   ", "             '     ", "█▀▀▀ █▀▀█ █▀▀█ █▀▀█", "█___ █__█ █__█ █^^^", "▀▀▀▀ ▀▀▀▀ ▀▀▀▀ ▀▀▀▀"],
}

/** The fork's own colour. It reads on dark and light, and means no status. */
export const FORK = "#22b57f"

export const go = {
  left: ["    ", "█▀▀▀", "█_^█", "▀▀▀▀"],
  right: ["    ", "█▀▀█", "█__█", "▀▀▀▀"],
}
