// Onboarding checklist generated on entering onboarding. Mandatory items
// block activation unless HR records an audited override with a reason.

import { addDays, daysBetween, type ActivationOverride, type ISODate, type OnboardingTask, type OnboardingTaskKey, type PeopleData, type RtwCheck } from "./types"
import { stateAsOf } from "./lifecycle-shared"

export const OVERRIDE_REASON_MIN = 10
export const RTW_EXPIRY_WARN_DAYS = 30
export const PROBATION_REVIEW_DAYS = 90

type TemplateItem = { key: OnboardingTaskKey; label: string; mandatory: boolean; dueOffset: number; owner: "hr" | "manager" }

export const ONBOARDING_TEMPLATE: TemplateItem[] = [
  { key: "contract-issued", label: "Contract issued", mandatory: true, dueOffset: -7, owner: "hr" },
  { key: "contract-signed", label: "Contract signed", mandatory: true, dueOffset: -1, owner: "hr" },
  { key: "rtw-check", label: "Right-to-work check", mandatory: true, dueOffset: -1, owner: "hr" },
  { key: "probation-start", label: "Probation started", mandatory: false, dueOffset: 0, owner: "manager" },
  { key: "probation-review", label: "Probation review", mandatory: false, dueOffset: PROBATION_REVIEW_DAYS, owner: "manager" },
  { key: "probation-end", label: "Probation outcome confirmed", mandatory: false, dueOffset: PROBATION_REVIEW_DAYS + 7, owner: "hr" },
]

export function buildChecklist(
  personId: string,
  episode: number,
  startDate: ISODate,
  owners: { hrId: string; managerId: string | null },
): OnboardingTask[] {
  return ONBOARDING_TEMPLATE.map((t) => ({
    id: `${personId}-e${episode}-${t.key}`,
    personId,
    episode,
    key: t.key,
    label: t.label,
    mandatory: t.mandatory,
    ownerId: t.owner === "manager" && owners.managerId ? owners.managerId : owners.hrId,
    dueDate: addDays(startDate, t.dueOffset),
    doneOn: null,
    outcome: null,
  }))
}

export function validateOverride(o: Pick<ActivationOverride, "reason" | "byId">, actorIsHr: boolean): string | null {
  if (!actorIsHr) return "Only HR can override onboarding."
  if (!o.byId) return "The person overriding is required."
  if (!o.reason || o.reason.trim().length < OVERRIDE_REASON_MIN) return `Give an override reason (at least ${OVERRIDE_REASON_MIN} characters).`
  return null
}

/** Why activation is blocked for this episode, or null when it can go ahead. */
export function activationBlock(
  tasks: readonly OnboardingTask[],
  rtw: RtwCheck | null,
  activationDate: ISODate,
  override: ActivationOverride | null,
): string | null {
  const missing = tasks.filter((t) => t.mandatory && !t.doneOn).map((t) => t.label)
  if (!rtw || rtw.evidenceStatus !== "verified") {
    if (!missing.includes("Right-to-work check")) missing.push("Right-to-work check")
  } else if (rtw.expiryOn && rtw.expiryOn <= activationDate) {
    missing.push("Right-to-work permission has expired")
  }
  if (!missing.length) return null
  if (override && override.reason.trim().length >= OVERRIDE_REASON_MIN) return null
  return `Can't activate yet: ${missing.join(", ")} outstanding. HR can record an override with a reason.`
}

export function activationBlockFor(data: PeopleData, personId: string, activationDate: ISODate): string | null {
  const st = stateAsOf(data.lifecycle, personId, activationDate)
  const episode = st?.episode ?? 1
  const tasks = data.onboarding.filter((t) => t.personId === personId && t.episode === episode)
  const rtw = data.rtw.find((r) => r.personId === personId && r.episode === episode) ?? null
  const ov = data.overrides.find((o) => o.personId === personId && o.episode === episode) ?? null
  return activationBlock(tasks, rtw, activationDate, ov)
}

export type OnboardingException = {
  personId: string
  kind: "rtw-expired" | "rtw-expiring" | "rtw-recheck-due" | "probation-review-overdue" | "task-overdue"
  detail: string
  date: ISODate
}

export function onboardingExceptions(data: PeopleData, today: ISODate): OnboardingException[] {
  const out: OnboardingException[] = []
  for (const p of data.people) {
    const st = stateAsOf(data.lifecycle, p.id, today)
    if (!st || !["onboarding", "active", "suspended"].includes(st.state)) continue
    const rtw = data.rtw.find((r) => r.personId === p.id && r.episode === st.episode)
    if (rtw?.expiryOn) {
      if (rtw.expiryOn <= today) out.push({ personId: p.id, kind: "rtw-expired", detail: "Right-to-work permission expired", date: rtw.expiryOn })
      else if (daysBetween(today, rtw.expiryOn) <= RTW_EXPIRY_WARN_DAYS)
        out.push({ personId: p.id, kind: "rtw-expiring", detail: `Right-to-work expires in ${daysBetween(today, rtw.expiryOn)} days`, date: rtw.expiryOn })
    }
    if (rtw?.recheckOn && rtw.recheckOn <= today) out.push({ personId: p.id, kind: "rtw-recheck-due", detail: "Right-to-work recheck due", date: rtw.recheckOn })
    for (const t of data.onboarding.filter((x) => x.personId === p.id && x.episode === st.episode && !x.doneOn && x.dueDate < today)) {
      if (t.key === "probation-review")
        out.push({ personId: p.id, kind: "probation-review-overdue", detail: "Probation review overdue", date: t.dueDate })
      else if (st.state === "onboarding" || t.key.startsWith("probation"))
        out.push({ personId: p.id, kind: "task-overdue", detail: `${t.label} overdue`, date: t.dueDate })
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date))
}
