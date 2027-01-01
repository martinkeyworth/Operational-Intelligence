/**
 * Blank is not the same as £0. A blank box means "not entered"; an explicit 0
 * means "entered, and it was £0". Every takings form parses its money boxes
 * through this so a blank can never be saved (and so counted as entered).
 */

export type EnteredAmount = { kind: "blank" } | { kind: "invalid" } | { kind: "value"; value: number }

export function parseEnteredAmount(raw: FormDataEntryValue | null | undefined): EnteredAmount {
  if (raw == null) return { kind: "blank" }
  const s = String(raw).trim()
  if (s === "") return { kind: "blank" }
  const n = Number(s)
  if (!Number.isFinite(n) || n < 0) return { kind: "invalid" }
  return { kind: "value", value: n }
}

/**
 * Parse the named boxes; all must be filled. Returns the values, or an error
 * naming the blank/invalid boxes so the user knows to type 0 for "none".
 */
export function requireEnteredAmounts<K extends string>(
  fields: Record<K, { raw: FormDataEntryValue | null | undefined; label: string }>,
): { ok: true; values: Record<K, number> } | { ok: false; error: string } {
  const values = {} as Record<K, number>
  const blank: string[] = []
  const invalid: string[] = []
  for (const key of Object.keys(fields) as K[]) {
    const f = fields[key]
    const p = parseEnteredAmount(f.raw)
    if (p.kind === "blank") blank.push(f.label)
    else if (p.kind === "invalid") invalid.push(f.label)
    else values[key] = p.value
  }
  if (invalid.length) return { ok: false, error: `${invalid.join(", ")} must be a number of £0 or more.` }
  if (blank.length)
    return {
      ok: false,
      error: `${blank.join(", ")} ${blank.length === 1 ? "is" : "are"} blank. Enter 0 if there was none. A blank box counts as not entered.`,
    }
  return { ok: true, values }
}

/** What a money box shows for a stored row: the stored figure (0 included) once entered, blank otherwise. */
export function enteredBoxValue(entered: boolean, value: number): string {
  return entered ? String(value) : ""
}
