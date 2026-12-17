// Effective-dated, append-only attribute history (type, site, manager, role,
// pay basis, hours). Current values are derived as-of a date; nothing is
// overwritten. Periods cannot overlap because each value runs until the next
// change for the same attribute.

import {
  ATTR_KEYS,
  ATTR_LABEL,
  addDays,
  isIsoDate,
  type AttrChange,
  type AttrKey,
  type AttrValues,
  type AuditRecord,
  type ISODate,
} from "./types"

export const REASON_MIN = 5

export function changesFor(changes: readonly AttrChange[], personId: string, attr: AttrKey): AttrChange[] {
  return changes
    .filter((c) => c.personId === personId && c.attr === attr)
    .sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? -1 : a.effectiveFrom > b.effectiveFrom ? 1 : 0))
}

export function valueAsOf<K extends AttrKey>(
  changes: readonly AttrChange[],
  personId: string,
  attr: K,
  date: ISODate,
): AttrValues[K] | null {
  let found: AttrValues[K] | null = null
  for (const c of changesFor(changes, personId, attr)) {
    if (c.effectiveFrom > date) break
    found = c.value as AttrValues[K]
  }
  return found
}

export type Snapshot = { [K in AttrKey]: AttrValues[K] | null }

export function snapshotAsOf(changes: readonly AttrChange[], personId: string, date: ISODate): Snapshot {
  return {
    employmentType: valueAsOf(changes, personId, "employmentType", date),
    siteId: valueAsOf(changes, personId, "siteId", date),
    managerId: valueAsOf(changes, personId, "managerId", date),
    role: valueAsOf(changes, personId, "role", date),
    payBasis: valueAsOf(changes, personId, "payBasis", date),
    weeklyHours: valueAsOf(changes, personId, "weeklyHours", date),
  }
}

export type Segment<V> = { from: ISODate; to: ISODate; value: V | null }

/** The values of one attribute across [from, to], split on every change date. */
export function segments<K extends AttrKey>(
  changes: readonly AttrChange[],
  personId: string,
  attr: K,
  from: ISODate,
  to: ISODate,
): Segment<AttrValues[K]>[] {
  const cuts = changesFor(changes, personId, attr)
    .map((c) => c.effectiveFrom)
    .filter((d) => d > from && d <= to)
  const starts = [from, ...cuts]
  return starts.map((s, i) => ({
    from: s,
    to: i + 1 < starts.length ? addDays(starts[i + 1], -1) : to,
    value: valueAsOf(changes, personId, attr, s),
  }))
}

const sameValue = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

function valueError(c: Pick<AttrChange, "attr" | "value">): string | null {
  const v = c.value as unknown
  switch (c.attr) {
    case "employmentType":
      return v === "employed" || v === "self-employed" ? null : "Employment type must be employed or self-employed."
    case "siteId":
      return Number.isInteger(v) && (v as number) > 0 ? null : "Choose a site."
    case "managerId":
      return v === null || (typeof v === "string" && v.length > 0) ? null : "Choose a manager."
    case "role":
      return typeof v === "string" && v.trim().length > 1 ? null : "Enter a role."
    case "weeklyHours":
      return typeof v === "number" && v >= 0 && v <= 60 ? null : "Weekly hours must be 0–60."
    case "payBasis": {
      const p = v as { kind?: string; rate?: number; pct?: number }
      if (p?.kind === "hourly") return typeof p.rate === "number" && p.rate > 0 && p.rate < 200 ? null : "Hourly rate must be above £0."
      if (p?.kind === "profit-split") return typeof p.pct === "number" && p.pct > 0 && p.pct <= 100 ? null : "Split must be 1–100%."
      return "Pay basis must be hourly or profit split."
    }
  }
}

export type ProposedChange = Omit<AttrChange, "id" | "changedAt">

/**
 * Why a proposed change must be refused, or null. Append-only: a change may
 * not be dated on or before the latest change for that attribute, and may not
 * land inside a payroll period HR has already approved for this person.
 */
export function validateAttrChange(
  changes: readonly AttrChange[],
  proposed: ProposedChange,
  ctx: { today: ISODate; actorIsHr: boolean; lockedThrough?: ISODate | null },
): string | null {
  if (!ctx.actorIsHr) return "Only HR can change employment details."
  if (!ATTR_KEYS.includes(proposed.attr)) return "Unknown field."
  if (!isIsoDate(proposed.effectiveFrom)) return "Enter a valid effective date."
  if (!proposed.changedBy) return "The person making the change is required."
  if (!proposed.reason || proposed.reason.trim().length < REASON_MIN) return `Give a reason (at least ${REASON_MIN} characters).`
  const bad = valueError(proposed)
  if (bad) return bad
  if (proposed.effectiveFrom > addDays(ctx.today, 366)) return "Effective date is more than a year away."
  const history = changesFor(changes, proposed.personId, proposed.attr)
  const latest = history[history.length - 1]
  if (latest && proposed.effectiveFrom <= latest.effectiveFrom)
    return `${ATTR_LABEL[proposed.attr]} already has a change on ${latest.effectiveFrom}. History is append-only: date the new change after it.`
  if (ctx.lockedThrough && proposed.effectiveFrom <= ctx.lockedThrough)
    return `Payroll is already approved through ${ctx.lockedThrough}. Date the change after that, or raise a correction with HR.`
  const before = valueAsOf(changes, proposed.personId, proposed.attr, proposed.effectiveFrom)
  if (latest && sameValue(before, proposed.value)) return `${ATTR_LABEL[proposed.attr]} is already that value on that date.`
  return null
}

/** Append the change and the matching audit record. Never mutates the input. */
export function applyAttrChange(
  changes: readonly AttrChange[],
  proposed: ProposedChange,
  id: string,
  at: string,
): { changes: AttrChange[]; change: AttrChange; audit: AuditRecord } {
  const before = valueAsOf(changes, proposed.personId, proposed.attr, proposed.effectiveFrom)
  const change = { ...proposed, id, changedAt: at } as AttrChange
  return {
    changes: [...changes, change],
    change,
    audit: {
      entity: "people_attribute_change",
      entityId: id,
      personId: proposed.personId,
      action: `change-${proposed.attr}`,
      before,
      after: proposed.value,
      effectiveDate: proposed.effectiveFrom,
      reason: proposed.reason,
      actorId: proposed.changedBy,
      at,
    },
  }
}
