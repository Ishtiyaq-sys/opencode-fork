import { parseThemeDocument, type ModeDefinition, type ThemeDocument } from "@opencode/theme/tui"
import opencodeBase from "./assets/v2/opencode.json" with { type: "json" }

export type BuiltinThemePackName = "harness-bots" | "focus" | "cozy" | "high-contrast"

type BothModes = ThemeDocument & {
  readonly light: ModeDefinition
  readonly dark: ModeDefinition
}

interface PackOverride {
  readonly accent: string
  readonly interactive: string
  readonly darkBorder?: string
  readonly lightBorder?: string
  readonly darkGray?: Readonly<Record<string, string>>
  readonly lightGray?: Readonly<Record<string, string>>
}

const PACK_OVERRIDES: Readonly<Record<BuiltinThemePackName, PackOverride>> = {
  // Electric robotics console for the harness & bot crew: violet identity badges + cool slate surfaces.
  "harness-bots": {
    accent: "$hue.purple",
    interactive: "$hue.blue",
    darkBorder: "#4e5d7a",
    lightBorder: "#8c9bb8",
    darkGray: {
      "100": "#f8fafc",
      "200": "#cbd5e1",
      "300": "#94a3b8",
      "400": "#475569",
      "500": "#334155",
      "600": "#1e293b",
      "700": "#151d2e",
      "800": "#0f172a",
      "900": "#090d16",
    },
  },
  // Low-distraction monochrome developer theme so code diffs and errors stand out immediately.
  focus: {
    accent: "$hue.gray",
    interactive: "$hue.blue",
    darkBorder: "#383838",
    lightBorder: "#c4c4c4",
  },
  // Warm espresso/parchment developer theme for long coding sessions.
  cozy: {
    accent: "$hue.orange",
    interactive: "$hue.orange",
    darkBorder: "#594b42",
    lightBorder: "#c2b5a8",
    darkGray: {
      "100": "#fbf6f0",
      "200": "#cfc2b6",
      "300": "#9c8d80",
      "400": "#5c5147",
      "500": "#3f3731",
      "600": "#2c2622",
      "700": "#201c19",
      "800": "#171412",
      "900": "#100d0b",
    },
    lightGray: {
      "100": "#1c1714",
      "200": "#574d46",
      "300": "#877c73",
      "400": "#bdb3a9",
      "500": "#e4dcd4",
      "600": "#eee8e1",
      "700": "#f5f0ea",
      "800": "#faf7f2",
      "900": "#fffdf9",
    },
  },
  // Maximum-legibility accessibility pack (WCAG AAA contrast on pure black/white surfaces).
  "high-contrast": {
    accent: "$hue.blue",
    interactive: "$hue.blue",
    darkBorder: "#ffffff",
    lightBorder: "#000000",
    darkGray: {
      "100": "#ffffff",
      "200": "#e6e6e6",
      "300": "#c0c0c0",
      "400": "#767676",
      "500": "#404040",
      "600": "#242424",
      "700": "#141414",
      "800": "#0a0a0a",
      "900": "#000000",
    },
    lightGray: {
      "100": "#000000",
      "200": "#242424",
      "300": "#4d4d4d",
      "400": "#8a8a8a",
      "500": "#d4d4d4",
      "600": "#e6e6e6",
      "700": "#f0f0f0",
      "800": "#f8f8f8",
      "900": "#ffffff",
    },
  },
}

const cache = new Map<BuiltinThemePackName, BothModes>()

function buildThemePack(name: BuiltinThemePackName): BothModes {
  const existing = cache.get(name)
  if (existing) return existing
  const spec = PACK_OVERRIDES[name]
  const raw = {
    ...opencodeBase,
    base: {
      ...opencodeBase.base,
      ...(spec.darkBorder ? { border: { base: spec.darkBorder } } : {}),
    },
    light: {
      ...opencodeBase.light,
      ...(spec.lightBorder ? { border: { base: spec.lightBorder } } : {}),
      hue: {
        ...opencodeBase.light.hue,
        ...(spec.lightGray ? { gray: spec.lightGray } : {}),
        accent: spec.accent,
        interactive: spec.interactive,
      },
    },
    dark: {
      ...opencodeBase.dark,
      hue: {
        ...opencodeBase.dark.hue,
        ...(spec.darkGray ? { gray: spec.darkGray } : {}),
        accent: spec.accent,
        interactive: spec.interactive,
      },
    },
  }
  const parsed = parseThemeDocument(raw, name) as BothModes
  cache.set(name, parsed)
  return parsed
}

export function getBuiltinThemePacks(): Readonly<Record<BuiltinThemePackName, BothModes>> {
  return {
    "harness-bots": buildThemePack("harness-bots"),
    focus: buildThemePack("focus"),
    cozy: buildThemePack("cozy"),
    "high-contrast": buildThemePack("high-contrast"),
  }
}
