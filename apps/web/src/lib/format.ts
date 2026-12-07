// Calendar days are `YYYY-MM-DD` strings. They are parsed into UTC midnight and formatted in UTC,
// so no browser time zone can shift a day.

const toUtcDate = (iso: string) => {
  const [year = 0, month = 1, day = 1] = iso.slice(0, 10).split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day))
}

const toIso = (date: Date) => date.toISOString().slice(0, 10)

const dateFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'UTC',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
})

const weekdayFormat = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'short' })

/** "6 Dec 2026" */
export const formatDate = (iso: string) => dateFormat.format(toUtcDate(iso))

/** "Sun 6 Dec 2026" */
export const formatDateLong = (iso: string) => {
  const date = toUtcDate(iso)
  return `${weekdayFormat.format(date)} ${dateFormat.format(date)}`
}

export const addDays = (iso: string, days: number) => {
  const date = toUtcDate(iso)
  date.setUTCDate(date.getUTCDate() + days)
  return toIso(date)
}

/** `[validFrom, validTo)`: "1 Mar 2024 - 30 Jun 2026", or "from 1 Mar 2024" when open. */
export const formatRange = (validFrom: string, validTo: string | null | undefined) =>
  validTo
    ? `${formatDate(validFrom)} - ${formatDate(addDays(validTo, -1))}`
    : `from ${formatDate(validFrom)}`

const instantFormat = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

/** A timestamp in the viewer's clock: "6 Dec 2026, 14:05". */
export const formatInstant = (iso: string) => instantFormat.format(new Date(iso))

export const initials = (name: string) => {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  const first = parts[0]?.[0] ?? ''
  const last = parts.length > 1 ? (parts.at(-1)?.[0] ?? '') : ''
  return `${first}${last}`.toUpperCase() || '?'
}

const regionNames = new Intl.DisplayNames(['en-GB'], { type: 'region' })

export const countryName = (code: string) => {
  try {
    return regionNames.of(code.toUpperCase()) ?? code
  } catch {
    return code
  }
}

export const plural = (count: number, one: string, many: string) =>
  `${count} ${count === 1 ? one : many}`

/** 24 -> "2 years", 18 -> "18 months", 0 -> "0 months". */
export const tenureText = (months: number) =>
  months >= 12 && months % 12 === 0
    ? plural(months / 12, 'year', 'years')
    : plural(months, 'month', 'months')
