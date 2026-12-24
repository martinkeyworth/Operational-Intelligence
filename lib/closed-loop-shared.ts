/**
 * Closed loop (22 Dec 2026). Pure rules for turning an instruction sent
 * outside the app into an owned, dated, closable action, and for giving
 * KPI-generated governance actions a due date so the overdue sweep can fire.
 * Escalation of overdue actions goes to the COO only (ESCALATION_EMAILS).
 */

export type ChecklistItem = { label: string; done: boolean; doneBy?: string | null; doneAt?: string | null; source?: string | null; answer?: string | null }

export const EXTERNAL_INSTRUCTION_SOURCES = ["Email", "Phone call", "Meeting", "Message", "Other"] as const
export type ExternalInstructionSource = (typeof EXTERNAL_INSTRUCTION_SOURCES)[number]

export const LIMITS = { title: 200, description: 2000, sourceNote: 500, reference: 200, checklistItem: 200, checklistItems: 12, coOwners: 4 }

const ISO = /^\d{4}-\d{2}-\d{2}$/

function isoOf(d: Date): string {
  return d.toISOString().slice(0, 10)
}

/** The Monday strictly after the given ISO date (a Monday maps to the next one). */
export function nextMondayAfter(iso: string): string {
  const d = new Date(`${iso}T12:00:00Z`)
  const dow = d.getUTCDay() // 0 Sun .. 6 Sat
  const add = ((8 - dow) % 7) || 7
  d.setUTCDate(d.getUTCDate() + add)
  return isoOf(d)
}

/** Due date for a weekly KPI governance action raised for a week ending (Sat). */
export function kpiActionDueDate(weekEnding: string): string {
  return nextMondayAfter(weekEnding)
}

export type ExternalInstructionInput = {
  title: string
  description: string | null
  ownerUserId: string
  coOwnerUserIds: string[]
  dueDate: string
  functionArea: string
  source: ExternalInstructionSource
  fromName: string
  receivedOn: string
  checklist: ChecklistItem[]
}

export type Validated<T> = { ok: true; value: T } | { ok: false; error: string }

/** Validate the "log an instruction sent outside the app" form. */
export function validateExternalInstruction(
  raw: Record<string, unknown>,
  knownUserIds: Set<string>,
  today: string,
): Validated<ExternalInstructionInput> {
  const s = (k: string) => String(raw[k] ?? "").trim()
  const title = s("title")
  if (!title) return { ok: false, error: "Give the action a title." }
  if (title.length > LIMITS.title) return { ok: false, error: `Title must be ${LIMITS.title} characters or fewer.` }
  const description = s("description") || null
  if (description && description.length > LIMITS.description) return { ok: false, error: "Description is too long." }
  const ownerUserId = s("ownerUserId")
  if (!ownerUserId || !knownUserIds.has(ownerUserId)) return { ok: false, error: "Choose an owner." }
  const coRaw = Array.isArray(raw.coOwnerUserIds) ? (raw.coOwnerUserIds as unknown[]).map(String) : []
  const coOwnerUserIds = [...new Set(coRaw.map((x) => x.trim()).filter((x) => x && x !== ownerUserId))]
  if (coOwnerUserIds.some((id) => !knownUserIds.has(id))) return { ok: false, error: "Unknown co-owner." }
  if (coOwnerUserIds.length > LIMITS.coOwners) return { ok: false, error: `At most ${LIMITS.coOwners} co-owners.` }
  const dueDate = s("dueDate")
  if (!ISO.test(dueDate)) return { ok: false, error: "Set a due date." }
  if (dueDate < today) return { ok: false, error: "The due date can't be in the past." }
  const functionArea = s("functionArea") || "Strategy"
  const sourceRaw = s("source")
  const source = (EXTERNAL_INSTRUCTION_SOURCES as readonly string[]).includes(sourceRaw)
    ? (sourceRaw as ExternalInstructionSource)
    : "Email"
  const fromName = s("fromName")
  if (!fromName) return { ok: false, error: "Say who gave the instruction." }
  if (fromName.length > 100) return { ok: false, error: "Name is too long." }
  const receivedOn = s("receivedOn") || today
  if (!ISO.test(receivedOn) || receivedOn > today) return { ok: false, error: "Received date must be today or earlier." }
  const checklist = parseChecklistText(s("checklist"))
  if (!checklist.ok) return checklist
  return {
    ok: true,
    value: { title, description, ownerUserId, coOwnerUserIds, dueDate, functionArea, source, fromName, receivedOn, checklist: checklist.value },
  }
}

/** One checklist item per line; blank lines ignored. */
export function parseChecklistText(text: string): Validated<ChecklistItem[]> {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  if (lines.length > LIMITS.checklistItems) return { ok: false, error: `At most ${LIMITS.checklistItems} checklist items.` }
  if (lines.some((l) => l.length > LIMITS.checklistItem)) return { ok: false, error: "A checklist item is too long." }
  return { ok: true, value: lines.map((label) => ({ label, done: false })) }
}

export function sourceNoteFor(i: Pick<ExternalInstructionInput, "source" | "fromName" | "receivedOn">): string {
  return `${i.source} from ${i.fromName}, ${i.receivedOn} (logged in the app)`
}

/** Who may edit an action's reference / checklist / close it: owner, co-owner, or leadership. */
export function canWorkAction(
  viewer: { id: string; canViewDashboard?: boolean; isOwner?: boolean; isHrLead?: boolean },
  action: { ownerUserId: string | null; coOwnerUserIds: string[] },
): boolean {
  if (viewer.canViewDashboard || viewer.isOwner || viewer.isHrLead) return true
  return action.ownerUserId === viewer.id || action.coOwnerUserIds.includes(viewer.id)
}

export function toggleChecklist(items: ChecklistItem[], index: number, done: boolean, by: string, at: string): ChecklistItem[] {
  if (!Number.isInteger(index) || index < 0 || index >= items.length) return items
  return items.map((it, i) => (i === index ? { ...it, done, doneBy: done ? by : null, doneAt: done ? at : null } : it))
}

export function checklistProgress(items: ChecklistItem[]): { done: number; total: number } {
  return { done: items.filter((i) => i.done).length, total: items.length }
}

/**
 * Martin rule 24 Dec 2026: an action whose checklist is fully ticked is
 * complete, so it closes and leaves every to-do list (open lists filter
 * status <> 'Closed'). Unticking an item on a closed action reopens it.
 * Returns the new status, or null when the status should not change.
 */
export function statusAfterChecklist(items: ChecklistItem[], status: string): "Closed" | "In Progress" | null {
  if (!items.length) return null
  const allDone = items.every((i) => i.done)
  if (allDone && status !== "Closed") return "Closed"
  if (!allDone && status === "Closed") return "In Progress"
  return null
}

export function cleanReference(raw: string): Validated<string | null> {
  const v = raw.trim()
  if (!v) return { ok: true, value: null }
  if (v.length > LIMITS.reference) return { ok: false, error: "Reference is too long." }
  return { ok: true, value: v }
}

/* ------------------------------------------------------------------------ */
/* Part B: the instructions sent outside the app on 21 Dec 2026.            */
/* ------------------------------------------------------------------------ */

export const CLOSED_LOOP_SOURCE = "Email from Martin, 21 Dec 2026 (closed-loop audit 22 Dec)"

export type SeedAction = {
  key: string
  title: string
  description: string
  functionArea: string
  entryType: "Action" | "Issue"
  owners: ("luke" | "cosmin" | "mario" | "martin")[]
  dueDate: string
  priority: "High" | "Medium"
  checklist: string[]
  raid?: { type: "Issue"; title: string; owners: ("luke" | "cosmin")[] }
}

export const CLOSED_LOOP_ACTIONS: SeedAction[] = [
  {
    key: "rossco-police",
    title: "Report Rossco McKay RTB matter to police/Action Fraud and record the reference",
    description:
      "Report the Rossco McKay RTB matter to the police / Action Fraud. Record the crime reference number on this action once you have it.",
    functionArea: "HR",
    entryType: "Issue",
    owners: ["luke", "cosmin"],
    dueDate: "2026-12-29",
    priority: "High",
    checklist: [
      "Luke: confirm contract % and payment terms, and the date of the 40% variation",
      "Evidence pack: confirmation trail (who confirmed, when)",
      "Evidence pack: bank statements May to Dec 2026",
      "Evidence pack: cash RTB check",
      "Report made and police / Action Fraud reference recorded",
    ],
    raid: { type: "Issue", title: "Rossco McKay RTB matter: police / Action Fraud report", owners: ["luke", "cosmin"] },
  },
  {
    key: "google-special-hours",
    title: "Set Google special hours closed 25 Dec + 1 Jan on all profiles and match Booksy, confirm back",
    description: "Set special hours (closed) for 25 Dec 2026 and 1 Jan 2027 on every Google Business profile, make Booksy match, then confirm back.",
    functionArea: "Marketing",
    entryType: "Action",
    owners: ["mario"],
    dueDate: "2026-12-24",
    priority: "High",
    checklist: ["Google: all profiles closed 25 Dec", "Google: all profiles closed 1 Jan", "Booksy matches", "Confirmed back to Martin and Cosmin"],
  },
  {
    key: "jake-xmas-rota",
    title: "Correct Jake Wright Christmas Day rota entry (25 Dec) before HR approve TaxAssist w/e 26 Dec draft",
    description: "Fix Jake Wright's 25 Dec rota entry so the TaxAssist draft for w/e 26 Dec is right before HR approves it.",
    functionArea: "HR",
    entryType: "Action",
    owners: ["cosmin"],
    dueDate: "2026-12-24",
    priority: "High",
    checklist: ["Rota entry for 25 Dec corrected", "TaxAssist w/e 26 Dec draft re-checked"],
  },
  {
    key: "employment-types",
    title: "Set evidenced employment types for the remaining 11 unevidenced people",
    description:
      "Set an evidenced employment type for each of the 11 people still unevidenced. Logan was already done by Luke on 21 Dec 2026, so he is not included.",
    functionArea: "HR",
    entryType: "Action",
    owners: ["luke", "cosmin"],
    dueDate: "2027-01-09",
    priority: "Medium",
    checklist: ["Logan done by Luke 21 Dec 2026 (already complete)", "Remaining 11 people evidenced"],
  },
  {
    key: "social-watcher",
    title: "Connect social watcher and complete feed-secret handover",
    description: "Connect the social media watcher and finish the feed-secret handover (secrets via Martin's password manager).",
    functionArea: "Marketing",
    entryType: "Action",
    owners: ["mario"],
    dueDate: "2027-01-09",
    priority: "Medium",
    checklist: ["Feed secrets received", "Social watcher connected", "First feed shows as connected"],
  },
  {
    key: "barclays",
    title: "Register for Barclays app/Online Banking and view the LTZ Academy document (account ending 9034)",
    description: "Martin's own action: register for the Barclays app / Online Banking and view the LTZ Academy document on the account ending 9034.",
    functionArea: "Strategy",
    entryType: "Action",
    owners: ["martin"],
    dueDate: "2027-01-09",
    priority: "Medium",
    checklist: ["Registered for Barclays app / Online Banking", "LTZ Academy document viewed"],
  },
]

/** Jake w/e 12 Dec pay confirmation RAID pair, matching I-004..I-017. */
export const JAKE_WEEK = "2026-12-12"
export const JAKE_PAIR_DUE = "2026-12-29"
