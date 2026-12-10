// Client-safe pay helpers shared by the HR pay screen and the Team Area.

export const MIN_WAGE_BANDS = [
  { key: "21plus", label: "21 and over" },
  { key: "18to20", label: "18 to 20" },
  { key: "under18", label: "Under 18" },
  { key: "apprentice", label: "Apprentice" },
] as const

export type MinWageBand = (typeof MIN_WAGE_BANDS)[number]["key"]

export function isMinWageBand(value: string): value is MinWageBand {
  return MIN_WAGE_BANDS.some((b) => b.key === value)
}

export function bandLabel(band: MinWageBand): string {
  return MIN_WAGE_BANDS.find((b) => b.key === band)?.label ?? band
}

export function ageOn(dob: string, onDate: string): number {
  const [y, m, d] = dob.split("-").map(Number)
  const [ty, tm, td] = onDate.split("-").map(Number)
  return ty - y - (tm < m || (tm === m && td < d) ? 1 : 0)
}

function addYears(iso: string, years: number): string {
  const [y, m, d] = iso.split("-").map(Number)
  return `${String(y + years).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`
}

/**
 * Which minimum-wage band applies to a person on a date. The apprentice rate
 * applies to apprentices under 19, or in the first year of their apprenticeship.
 * Returns the missing detail instead when the band can't be worked out.
 */
export function bandFor(
  person: { dateOfBirth: string | null; isApprentice: boolean; apprenticeStartDate: string | null },
  onDate: string,
): { band: MinWageBand | null; missing: string | null } {
  if (!person.dateOfBirth) return { band: null, missing: "date of birth" }
  const age = ageOn(person.dateOfBirth, onDate)

  if (person.isApprentice) {
    if (age < 19) return { band: "apprentice", missing: null }
    if (!person.apprenticeStartDate)
      return { band: null, missing: "apprenticeship start date" }
    if (onDate < addYears(person.apprenticeStartDate, 1))
      return { band: "apprentice", missing: null }
  }

  if (age >= 21) return { band: "21plus", missing: null }
  if (age >= 18) return { band: "18to20", missing: null }
  return { band: "under18", missing: null }
}

export function weeklyWage(hourlyRate: number, contractedHours: number | null): number | null {
  if (contractedHours == null) return null
  return Math.round(hourlyRate * contractedHours * 100) / 100
}

export function fmtDay(iso: string): string {
  return new Date(`${iso.slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  })
}

export function fmtMoney(n: number): string {
  return `£${n.toFixed(2)}`
}

export function fmtHours(n: number): string {
  return `${Number.isInteger(n) ? n : n.toFixed(2).replace(/0$/, "")}h`
}
