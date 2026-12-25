export interface QuietHours {
  /** 24-hour `HH:MM`, local time. */
  readonly start: string
  readonly end: string
}

/** Parses `HH:MM` (00:00..23:59) into minutes since midnight; undefined when invalid. */
export function parseClockMinutes(value: string) {
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(value.trim())
  if (!match) return undefined
  return Number(match[1]) * 60 + Number(match[2])
}

/** Whether `date` (local time) falls inside `[start, end)`, supporting overnight ranges such as `22:00` to `07:00`. */
export function isQuietHours(date: Date, quiet?: QuietHours) {
  if (!quiet) return false
  const start = parseClockMinutes(quiet.start)
  const end = parseClockMinutes(quiet.end)
  if (start === undefined || end === undefined || start === end) return false
  const now = date.getHours() * 60 + date.getMinutes()
  if (start < end) return now >= start && now < end
  return now >= start || now < end
}
