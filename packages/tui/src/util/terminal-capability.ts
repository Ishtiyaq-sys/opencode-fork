export type TerminalCapability = {
  /** Colours the terminal can show; `16` is the basic ANSI set (a Linux text console), `ascii` means none, so nothing may rely on colour. */
  readonly color: "truecolor" | "256" | "16" | "ascii"
  readonly multiplexer?: "tmux" | "screen"
  readonly ssh: boolean
  readonly columns: number
  readonly rows: number
  /** Too small for the companion to draw; it falls back to one status line. */
  readonly tiny: boolean
}

/** What this terminal can draw, read from its environment. A multiplexer or SSH hop can hide colour, so only what is announced counts. */
export function detectTerminal(
  env: Readonly<Record<string, string | undefined>>,
  size: { readonly columns: number; readonly rows: number },
): TerminalCapability {
  const term = env.TERM ?? ""
  const multiplexer = env.TMUX || term.startsWith("tmux") ? "tmux" : env.STY || term.startsWith("screen") ? "screen" : undefined
  const truecolor = /^(truecolor|24bit)$/i.test(env.COLORTERM ?? "") || env.WT_SESSION !== undefined || /direct|truecolor/.test(term)
  const color =
    env.NO_COLOR !== undefined || term === "dumb" || term === ""
      ? "ascii"
      : truecolor
        ? "truecolor"
        : /256/.test(term) || (env.COLORTERM ?? "") !== ""
          ? "256"
          : // Any other named terminal (linux, xterm, vt220…) announces the basic ANSI colours; behind a multiplexer only
            // what is announced counts.
            multiplexer
            ? "ascii"
            : "16"
  return {
    color,
    ...(multiplexer ? { multiplexer } : {}),
    ssh: Boolean(env.SSH_CONNECTION || env.SSH_TTY),
    columns: size.columns,
    rows: size.rows,
    tiny: size.columns < 24 || size.rows < 9,
  }
}

/** One plain line for /doctor. */
export function describeTerminal(capability: TerminalCapability) {
  return [
    capability.color === "truecolor"
      ? "24-bit colour"
      : capability.color === "256"
        ? "256 colours"
        : capability.color === "16"
          ? "16 colours"
          : "no colour, text only",
    capability.multiplexer ? `in ${capability.multiplexer}` : undefined,
    capability.ssh ? "over SSH" : undefined,
    `${capability.columns}×${capability.rows}`,
  ]
    .filter(Boolean)
    .join(", ")
}
