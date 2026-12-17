// Need-to-see access, enforced server-side. HR: everyone, every field.
// Manager: current direct reports only (follows the effective-dated manager
// history, ends on transfer or leaving), need-to-see fields only. Staff: own
// record. Views are built by whitelisting fields, never by deleting them.

import { snapshotAsOf, changesFor } from "./history-shared"
import { eventsFor, stateAsOf } from "./lifecycle-shared"
import { valueAsOf } from "./history-shared"
import type { AttrKey, ISODate, LifecycleState, PayBasis, PeopleData, Viewer } from "./types"

export type ViewLevel = "hr" | "manager" | "self"

/** States in which a manager still manages the person. Leavers and alumni drop out immediately. */
export const MANAGER_SCOPE_STATES: LifecycleState[] = ["onboarding", "active", "suspended"]

/** Attributes a manager may see in history. Pay basis is never one of them. */
export const MANAGER_VISIBLE_ATTRS: AttrKey[] = ["employmentType", "siteId", "managerId", "role", "weeklyHours"]

export function directReportsAsOf(data: PeopleData, managerPersonId: string, date: ISODate): string[] {
  return data.people
    .filter((p) => p.id !== managerPersonId)
    .filter((p) => valueAsOf(data.changes, p.id, "managerId", date) === managerPersonId)
    .filter((p) => {
      const s = stateAsOf(data.lifecycle, p.id, date)
      return !!s && MANAGER_SCOPE_STATES.includes(s.state)
    })
    .map((p) => p.id)
}

/**
 * The level at which `viewer` may see `personId`, or null. Manager scope is
 * always evaluated as of today — an as-of view for an earlier date never
 * re-opens a person who has since moved to another manager or left.
 */
export function viewLevel(data: PeopleData, viewer: Viewer | null, personId: string, today: ISODate): ViewLevel | null {
  if (!viewer || viewer.accountSuspended) return null
  if (!data.people.some((p) => p.id === personId)) return null
  if (viewer.isHr) return "hr"
  if (viewer.personId === personId) return "self"
  if (directReportsAsOf(data, viewer.personId, today).includes(personId)) return "manager"
  return null
}

export function visiblePeople(data: PeopleData, viewer: Viewer | null, today: ISODate): { personId: string; level: ViewLevel }[] {
  return data.people
    .map((p) => ({ personId: p.id, level: viewLevel(data, viewer, p.id, today) }))
    .filter((r): r is { personId: string; level: ViewLevel } => r.level !== null)
}

export type TimelineItem =
  | { kind: "lifecycle"; date: ISODate; label: string; reason: string; actorId: string; episode: number }
  | { kind: "change"; date: ISODate; attr: AttrKey; before: unknown; after: unknown; reason: string; actorId: string }

export type PersonView = {
  level: ViewLevel
  id: string
  name: string
  asOf: ISODate
  state: LifecycleState | null
  episode: number | null
  stateSince: ISODate | null
  current: {
    employmentType: string | null
    siteId: number | null
    managerId: string | null
    role: string | null
    weeklyHours: number | null
    /** HR and self only. */
    payBasis?: PayBasis | null
  }
  timeline: TimelineItem[]
  onboarding: { key: string; label: string; mandatory: boolean; dueDate: ISODate; done: boolean; ownerId: string }[]
  /** Managers get status and recheck date only; HR gets the full check. */
  rtw: { evidenceStatus: string; recheckOn: ISODate | null; type?: string; checkedOn?: ISODate | null; expiryOn?: ISODate | null; documentRef?: string } | null
  absences: { date: ISODate; kind: string; hours: number; reason?: string | null }[]
  rota: { date: ISODate; scheduledHours: number; workedHours: number; approved: boolean }[]
  /** HR and self only. */
  contact?: { email: string | null; phone: string | null }
  sensitive?: { niNumber: string; taxCode: string; bankLast4: string }
}

export function buildPersonView(data: PeopleData, personId: string, level: ViewLevel, asOf: ISODate): PersonView {
  const person = data.people.find((p) => p.id === personId)
  if (!person) throw new Error("Person not found")
  const full = level === "hr" || level === "self"
  const snap = snapshotAsOf(data.changes, personId, asOf)
  const state = stateAsOf(data.lifecycle, personId, asOf)

  const timeline: TimelineItem[] = []
  for (const e of eventsFor(data.lifecycle, personId)) {
    if (e.effectiveDate > asOf) continue
    timeline.push({ kind: "lifecycle", date: e.effectiveDate, label: e.to, reason: e.reason, actorId: e.actorId, episode: e.episode })
  }
  const attrs: AttrKey[] = full ? ["employmentType", "siteId", "managerId", "role", "payBasis", "weeklyHours"] : MANAGER_VISIBLE_ATTRS
  for (const attr of attrs) {
    let before: unknown = null
    for (const c of changesFor(data.changes, personId, attr)) {
      if (c.effectiveFrom > asOf) break
      timeline.push({ kind: "change", date: c.effectiveFrom, attr, before, after: c.value, reason: c.reason, actorId: c.changedBy })
      before = c.value
    }
  }
  timeline.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))

  const episode = state?.episode ?? null
  const rtwRow = data.rtw.find((r) => r.personId === personId && r.episode === episode) ?? null
  const rtw = rtwRow
    ? level === "hr"
      ? { evidenceStatus: rtwRow.evidenceStatus, recheckOn: rtwRow.recheckOn, type: rtwRow.type, checkedOn: rtwRow.checkedOn, expiryOn: rtwRow.expiryOn, documentRef: rtwRow.documentRef }
      : { evidenceStatus: rtwRow.evidenceStatus, recheckOn: rtwRow.recheckOn }
    : null

  return {
    level,
    id: person.id,
    name: person.name,
    asOf,
    state: state?.state ?? null,
    episode,
    stateSince: state?.since ?? null,
    current: {
      employmentType: snap.employmentType,
      siteId: snap.siteId,
      managerId: snap.managerId,
      role: snap.role,
      weeklyHours: snap.weeklyHours,
      ...(full ? { payBasis: snap.payBasis } : {}),
    },
    timeline,
    onboarding: data.onboarding
      .filter((t) => t.personId === personId && t.episode === episode)
      .map((t) => ({ key: t.key, label: t.label, mandatory: t.mandatory, dueDate: t.dueDate, done: !!t.doneOn, ownerId: t.ownerId })),
    rtw,
    absences: data.absences
      .filter((a) => a.personId === personId && a.date <= asOf)
      .map((a) => (full ? { date: a.date, kind: a.kind, hours: a.hours, reason: a.reason } : { date: a.date, kind: a.kind, hours: a.hours })),
    rota: data.rota
      .filter((r) => r.personId === personId && r.date <= asOf)
      .map((r) => ({ date: r.date, scheduledHours: r.scheduledHours, workedHours: r.workedHours, approved: r.approved })),
    ...(full ? { contact: person.contact, sensitive: person.sensitive } : {}),
  }
}
