import { createRoot, createSignal } from "solid-js"

/**
 * Linear view: no animation, a text-only bot, and a short line whenever something needs the user. Screen readers cope badly
 * with full-screen redraws, so this is the one switch the plugins that animate or announce all read.
 */
export const [linear, setLinear] = createRoot(() => createSignal(false))

/** Whether the Ethereal companion is on screen, so the older text crew strip does not show the same helpers twice. */
export const [companionActive, setCompanionActive] = createRoot(() => createSignal(false))
