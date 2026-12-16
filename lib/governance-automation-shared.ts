// Items 5-7: access review, cadence proof, change control. Pure, client-safe, tested.

// --- 5. Monthly access review --------------------------------------------

export type AccessDecision = "keep" | "change" | "remove"
export type AccessSubject = {
  key: string // "user:<id>" or "barber:<id>" for people with no login
  userId: string | null
  name: string
  email: string | null
  roles: string[]
  site: string | null
  manager: string | null
  lastActive: string | null
  state: "active" | "inactive" | "suspended" | "no-login"
}

export function reviewPeriod(today: string): string {
  return today.slice(0, 7)
}
/** Due on the 7th of the month. */
export function reviewDueOn(period: string): string {
  return `${period}-07`
}
export function reviewOverdue(dueOn: string, status: string, today: string): boolean {
  return status !== "completed" && today > dueOn
}

/**
 * HR decides keep/change/remove. A reviewer can't decide on their own access.
 * change/remove additionally need a SECOND HR approver before they count, and
 * the actual change is made in the existing People & Access flow.
 */
export function accessDecisionBlock(input: {
  reviewer: { id: string; isHr: boolean }
  subject: AccessSubject
  decision: string
  note: string
  reviewStatus: string
}): string | null {
  if (!input.reviewer.isHr) return "Only HR can record access review decisions."
  if (input.reviewStatus === "completed") return "This month's review is already completed."
  if (!["keep", "change", "remove"].includes(input.decision)) return "Choose keep, change or remove."
  if (input.subject.userId && input.subject.userId === input.reviewer.id) {
    return "You can't review your own access. Another HR reviewer must."
  }
  if (input.decision !== "keep" && input.note.trim().length < 5) return "Say what should change (at least 5 characters)."
  return null
}

export function accessApprovalBlock(input: {
  approver: { id: string; isHr: boolean }
  decidedBy: string
  decision: string
  subjectUserId: string | null
  alreadyApproved: boolean
}): string | null {
  if (!input.approver.isHr) return "Only HR can approve access changes."
  if (input.decision === "keep") return "Keep decisions don't need a second approval."
  if (input.alreadyApproved) return "Already approved."
  if (input.approver.id === input.decidedBy) return "A second HR approver must approve this change."
  if (input.subjectUserId && input.approver.id === input.subjectUserId) return "You can't approve a change to your own access."
  return null
}

export function reviewCompletion(subjects: AccessSubject[], decisions: { subjectKey: string; decision: string; approvedAt: string | null }[]):
  { decided: number; total: number; awaitingApproval: number; complete: boolean } {
  const byKey = new Map(decisions.map((d) => [d.subjectKey, d]))
  const decided = subjects.filter((s) => byKey.has(s.key)).length
  const awaitingApproval = decisions.filter((d) => d.decision !== "keep" && !d.approvedAt).length
  return { decided, total: subjects.length, awaitingApproval, complete: decided === subjects.length && awaitingApproval === 0 }
}

// --- 6. Cadence proof -----------------------------------------------------

export type CadenceItem = {
  key: string
  title: string
  owner: string
  dueOn: string
  completedOn: string | null
  evidence: string | null
  state: "on-time" | "late" | "missed" | "upcoming"
}

/** completedOn <= dueOn on time; after due late; nothing and due passed missed. */
export function cadenceState(dueOn: string, completedOn: string | null, today: string): CadenceItem["state"] {
  if (completedOn) return completedOn <= dueOn ? "on-time" : "late"
  return today > dueOn ? "missed" : "upcoming"
}

export function attestBlock(input: { isCoo: boolean; alreadyAttested: boolean; items: CadenceItem[]; note: string }): string | null {
  if (!input.isCoo) return "Only the COO (Cosmin) attests cadence."
  if (input.alreadyAttested) return "This period is already attested."
  const missed = input.items.filter((i) => i.state === "missed").length
  if (missed > 0 && input.note.trim().length < 10) {
    return `${missed} item(s) were missed. Explain them in the note (at least 10 characters) to attest.`
  }
  return null
}

// --- 7. Change control / publish gate -------------------------------------

export type ChangeRecord = {
  status: string
  requestedByUserId: string
  approvedByUserId: string | null
  hasMigration: boolean | null
  migrationRef: string | null
  rollbackNote: string | null
  deployRef: string | null
}

export type GateCheck = { key: string; label: string; ok: boolean }

export function publishGate(c: ChangeRecord): GateCheck[] {
  return [
    { key: "approval", label: "HR approval recorded (not the requester)", ok: !!c.approvedByUserId && c.approvedByUserId !== c.requestedByUserId },
    { key: "migration", label: "Migration noted (none, or reference given)", ok: c.hasMigration === false || (c.hasMigration === true && !!c.migrationRef?.trim()) },
    { key: "rollback", label: "Rollback note written", ok: (c.rollbackNote?.trim().length ?? 0) >= 10 },
    { key: "deploy", label: "Deploy / PR reference given", ok: !!c.deployRef?.trim() },
    { key: "audit", label: "Audit entry (written automatically when marked published)", ok: true },
  ]
}

export function publishBlock(c: ChangeRecord, actor: { isHr: boolean }): string | null {
  if (!actor.isHr) return "Only HR can mark a change published."
  if (c.status === "published") return "Already marked published."
  if (c.status === "rejected") return "This change was rejected."
  const failed = publishGate(c).filter((g) => !g.ok)
  if (failed.length) return `Publish gate not met: ${failed.map((g) => g.label).join("; ")}.`
  return null
}
