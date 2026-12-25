export * as OrchestrationFit from "./fit.js"

import { Token } from "../util/token.js"

/**
 * Fitting text to a limit. Text up to the limit is passed on whole; past it, the whole text is saved to a file and what
 * goes on is a summary of about `target` tokens that names the file, so shortening what a node reads never loses what
 * was written. If no summary can be made, the first and last part stand in for it; the file still holds everything.
 */

export const over = (text: string, limitTokens: number) => Token.estimate(text) > limitTokens

/** What the summarizer is asked; it sees only this text, so the rules are in the request. */
export const request = (purpose: string, target: number, text: string) =>
  [
    `Summarize this ${purpose} in about ${target} tokens for the next reader, who has not seen it.`,
    "Keep every file path, command, number, error message, decision and open question exactly as written.",
    "Say nothing that is not in the text: no advice, no guesses, no filler. If something is unclear, say it is unclear.",
    "",
    "<text>",
    text,
    "</text>",
  ].join("\n")

/** The summarizer is fed at most this much at a time, so a huge text cannot overflow its own context. */
export const MAX_INPUT_CHARS = 400_000

/** The text in pieces the summarizer can take, each summarized in turn: no part of it is left out (`CH-16`). */
export const chunks = (text: string) =>
  Array.from({ length: Math.max(1, Math.ceil(text.length / MAX_INPUT_CHARS)) }, (_, index) =>
    text.slice(index * MAX_INPUT_CHARS, (index + 1) * MAX_INPUT_CHARS),
  )

/** A stand-in when no summary could be made: the opening and the end, which usually hold the task and the result. */
export const excerpt = (text: string, target: number) => {
  const chars = target * 4
  return `${text.slice(0, Math.ceil(chars * 0.6))}\n[... omitted ...]\n${text.slice(-Math.floor(chars * 0.4))}`
}

export const compose = (body: string, original: string, file: string | undefined) =>
  `${body}\n(Summary of ${Token.estimate(original)} tokens${file ? `; full text: ${file}` : ""})`
