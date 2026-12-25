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

/** The d of the lettering with the fork growing from it: the small mark, where the whole lettering does not fit. */
export const mark = [" FfFfF", "   '  ", "█▀▀█  ", "█__█  ", "▀▀▀▀  "]
