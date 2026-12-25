import path from "path"
import { Hash } from "./hash.js"

export * as Account from "./account.js"

const PROFILE = /^[a-z0-9][a-z0-9_-]{0,31}$/

/**
 * Who shares this computer with whom: the OS account and the profile. Empty for the first account without a profile, whose ports
 * stay the known ones.
 */
export function owner(
  uid = process.getuid?.(),
  profile = process.env.OPENCODE_PROFILE,
  platform: NodeJS.Platform = process.platform,
) {
  return [uid !== undefined && uid > (platform === "darwin" ? 501 : 1000) ? String(uid) : "", profile ?? ""]
    .filter(Boolean)
    .join("/")
}

/** A port of this account and profile in place of `base`, so two of them can run the same service at once. */
export function port(base: number, who = owner()) {
  return who ? 10_000 + (Number.parseInt(Hash.fast(`${base}:${who}`).slice(0, 8), 16) % 50_000) : base
}

export const profilesRoot = (home: string) => path.join(home, ".opencode-profiles")

/** The environment that gives a profile its own settings, conversations, credentials, memory and service. */
export function profileEnv(name: string, home: string) {
  if (!PROFILE.test(name))
    throw new Error(
      `OPENCODE_PROFILE must be up to 32 lower-case letters, digits, "-" or "_", got ${JSON.stringify(name)}`,
    )
  const root = path.join(profilesRoot(home), name)
  return {
    OPENCODE_CONFIG_DIR: path.join(root, "config", "opencode"),
    XDG_DATA_HOME: path.join(root, "data"),
    XDG_STATE_HOME: path.join(root, "state"),
    OPENCODE_HARNESS_HOME: path.join(root, "harness"),
    // Keel writes down every request it is asked about.
    KEEL_HOME: path.join(root, "keel"),
  }
}
