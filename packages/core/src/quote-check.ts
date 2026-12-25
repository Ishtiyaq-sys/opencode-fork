export * as QuoteCheck from "./quote-check.js"

/**
 * Confirms quoted spans against their source (`CH-51`). A quote is `{ text, start, end }` where the range is a character
 * offset into the source text. It passes only when the source holds exactly that text at that range, byte for byte; a
 * quote that is close but moved, trimmed or reworded fails and says where the text actually is, if anywhere.
 */
export interface Quote {
  readonly text: string
  readonly start: number
  readonly end: number
}

export type Verdict =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: "range" | "mismatch" | "moved" | "absent"; readonly foundAt?: number }

export const verify = (source: string, quote: Quote): Verdict => {
  if (!Number.isInteger(quote.start) || !Number.isInteger(quote.end) || quote.start < 0 || quote.end > source.length || quote.end < quote.start)
    return { ok: false, reason: "range" }
  if (source.slice(quote.start, quote.end) === quote.text) return { ok: true }
  const at = source.indexOf(quote.text)
  if (at === -1 || quote.text === "") return { ok: false, reason: quote.text === "" ? "mismatch" : "absent" }
  return { ok: false, reason: "moved", foundAt: at }
}

/** A paragraph that sets one claim against another may be quoting only the half that suits it, so a person reads it. */
const CONTRAST = /\b(however|but|although|though|whereas|yet|despite|in contrast|on the other hand|nevertheless|except)\b/i

export const needsReview = (paragraph: string) => CONTRAST.test(paragraph)

/** The quotes that did not verify, and the claims whose paragraph carries a contrast marker. */
export const audit = (source: string, claims: ReadonlyArray<{ readonly paragraph: string; readonly quote: Quote }>) => ({
  failed: claims.flatMap((claim) => {
    const verdict = verify(source, claim.quote)
    return verdict.ok ? [] : [{ quote: claim.quote, verdict }]
  }),
  review: claims.filter((claim) => needsReview(claim.paragraph)).map((claim) => claim.quote),
})
