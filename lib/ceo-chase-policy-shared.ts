/**
 * CEO no-chase policy (Martin, Dec 2026).
 *
 * Martin is CEO and must not receive chase / reminder / escalation / nudge /
 * outstanding-item emails about OTHER people's work. He keeps only genuine
 * CEO-owned items (his own CEO response, the board report, items addressed to
 * him personally as the responsible person) and board-level information.
 *
 * Email recipients only: this never changes his access or HR-lead permissions.
 * Pure + client-safe so the policy is unit-tested and enforced in one place
 * (lib/email.ts sendEmail) for every caller.
 */

export const CEO_CHASE_EMAIL = "martin@lessthanzerobarbers.com"
export const HR_CHASE_EMAILS = ["cosmin@lessthanzerobarbers.com", "luke@lessthanzerobarbers.com"] as const

export type KindDecision =
  /** Chase/escalation about others' items: Martin is always removed. */
  | "no-ceo"
  /** Sent only to the direct owner of the item (manager / barber / action owner);
   *  Martin gets it only when it is his own item, so it is kept. */
  | "own-item"
  /** Genuine CEO-owned item (his own response / board approval). */
  | "ceo-owned"
  /** Board-level or FYI information, not a chase. */
  | "informational"

export type KindPolicy = { decision: KindDecision; owner: string; reason: string; borderline?: boolean }

export const KIND_POLICY: Record<string, KindPolicy> = {
  // HR chases — Cosmin + Luke only.
  hr_declaration_flag: { decision: "no-ceo", owner: "HR: Cosmin + Luke", reason: "Declaration review is an HR chase." },
  hr_cash_disputed: { decision: "no-ceo", owner: "HR: Cosmin + Luke", reason: "Disputed cash payment is an HR follow-up." },
  hr_details_changed: { decision: "no-ceo", owner: "HR: Cosmin + Luke", reason: "Personal details change needs HR review.", borderline: true },
  hr_hours_tasks: { decision: "no-ceo", owner: "HR: Cosmin + Luke", reason: "Apprentice hours awaiting HR confirmation." },
  hr_daily_digest: { decision: "no-ceo", owner: "HR: Cosmin + Luke", reason: "Daily HR compliance summary chases open issues owned by others." },
  // Weekly board cadence escalations — owners minus CEO (Cosmin).
  cadence_escalation: { decision: "no-ceo", owner: "COO Cosmin + responsible managers", reason: "Outstanding submissions escalation." },
  cadence_stalled_digest: { decision: "no-ceo", owner: "COO Cosmin", reason: "Daily stalled-report digest chases others' missing items." },
  cadence_auto_advance: { decision: "no-ceo", owner: "COO Cosmin + skipped leader", reason: "Notice that a stage was skipped; kept for Martin only when it is HIS CEO response that was skipped.", borderline: true },
  confirm_escalation: { decision: "no-ceo", owner: "COO Cosmin", reason: "Unconfirmed site-week escalation." },
  submission_alert: { decision: "no-ceo", owner: "COO Cosmin", reason: "Outstanding submissions alert." },
  auto_escalation: { decision: "no-ceo", owner: "COO Cosmin", reason: "Auto-escalated actions owned by others." },
  daily_exceptions: { decision: "no-ceo", owner: "COO Cosmin", reason: "Daily exceptions digest functions as a chase for others' items." },
  raid_ai_analysis: { decision: "no-ceo", owner: "Action owners, cc Cosmin", reason: "Per-owner action chase; CEO cc removed." },
  "team-1-2-1-overdue-escalation": { decision: "no-ceo", owner: "Training: Ravi + People: Luke", reason: "Overdue 1-2-1 / learning-plan review escalation; barber + manager (incl. Mario when he manages) are chased first by team-1-2-1-overdue." },
  "team-1-2-1-overdue-admin": { decision: "no-ceo", owner: "Training: Ravi + People: Luke", reason: "Legacy overdue 1-2-1 admin escalation (in email_log Jul 2026, no longer sent by code)." },
  "decision-request": { decision: "no-ceo", owner: "Decision owner(s)", reason: "Decision layer: request to the named owners; Martin sees the board log only." },
  "decision-overdue": { decision: "no-ceo", owner: "Decision owner(s)", reason: "Decision layer: daily overdue nudge to owners." },
  "decision-escalation": { decision: "no-ceo", owner: "Decision owner(s) + Cosmin (COO)", reason: "Decision layer: escalation to the cadence owner, never the CEO." },
  "cpd-chase-summary": { decision: "no-ceo", owner: "Training: Ravi + People: Luke + COO Cosmin", reason: "One summary per CPD chase run, To each leader only; never Martin." },
  "cpd-plan-missing": { decision: "no-ceo", owner: "Barber/apprentice (actor)", reason: "PREVIEW: no development plan; actor chased first." },
  "cpd-plan-missing-escalation": { decision: "no-ceo", owner: "Training: Ravi + People: Luke + person's manager", reason: "PREVIEW: escalation after the actor chase." },
  "cpd-plan-review-overdue": { decision: "no-ceo", owner: "Barber/apprentice (actor)", reason: "PREVIEW: monthly plan review not done (existing app rule)." },
  "cpd-plan-review-overdue-escalation": { decision: "no-ceo", owner: "Training: Ravi + People: Luke + person's manager", reason: "PREVIEW: escalation after the actor chase." },
  "cpd-action-overdue": { decision: "no-ceo", owner: "Barber/apprentice (actor)", reason: "PREVIEW: plan action past its target date." },
  "cpd-action-overdue-escalation": { decision: "no-ceo", owner: "Training: Ravi + People: Luke + person's manager", reason: "PREVIEW: escalation after the actor chase." },
  "cpd-evidence-missing": { decision: "no-ceo", owner: "Barber/apprentice (actor)", reason: "PREVIEW: completed action with no evidence notes (proxy)." },
  "cpd-evidence-missing-escalation": { decision: "no-ceo", owner: "Training: Ravi + People: Luke + person's manager", reason: "PREVIEW: escalation after the actor chase." },
  reminder: { decision: "no-ceo", owner: "Section owners", reason: "Generic 'update your section' reminder; Martin has no weekly section (Strategy routes to Cosmin).", borderline: true },
  // Own items — direct owner only.
  red_action_reminder: { decision: "own-item", owner: "Action owner", reason: "Sent only to the owner of the red action." },
  confirm_prompt: { decision: "own-item", owner: "Site manager", reason: "Sent only to the manager of the site." },
  "team-1-2-1-reminder": { decision: "own-item", owner: "Manager + barber", reason: "Only the two people in the 1-2-1." },
  "team-1-2-1-overdue": { decision: "own-item", owner: "Manager + barber", reason: "Only the two people in the 1-2-1." },
  "team-1-2-1-complete-link": { decision: "own-item", owner: "Manager", reason: "Only the manager of that 1-2-1." },
  "team-360-reminder": { decision: "own-item", owner: "Nominated reviewer", reason: "Only the reviewer asked for feedback." },
  "team-360-nominate-nudge": { decision: "own-item", owner: "Barber", reason: "Only the person nominating." },
  hr_manager_tasks: { decision: "own-item", owner: "Manager", reason: "Only the manager's own team tasks." },
  hr_apprentice_tasks: { decision: "own-item", owner: "Apprentice", reason: "Only the apprentice." },
  "team-1-2-1-invite": { decision: "own-item", owner: "Manager + barber", reason: "Calendar invite to the two people in the 1-2-1." },
  "team-1-2-1-move": { decision: "own-item", owner: "Manager + barber", reason: "Moved 1-2-1 to the two people in it." },
  "team-1-2-1-complete": { decision: "own-item", owner: "Manager + barber", reason: "Completed 1-2-1 record to the two people in it." },
  "team-360-invite": { decision: "own-item", owner: "Nominated reviewer", reason: "Only the reviewer asked for feedback." },
  "pay-confirmation-request": { decision: "own-item", owner: "Individual", reason: "Owner-sent request to the one person who must confirm their own pay weeks." },
  "vle-review-chase": { decision: "own-item", owner: "Individual apprentice", reason: "Monthly VLE review chase to the apprentice whose review isn't confirmed; never Martin." },
  "vle-review-summary": { decision: "no-ceo", owner: "Training: Ravi", reason: "One summary per VLE chase run, To Ravi only; never Martin." },
  "pay-confirm-chase": { decision: "own-item", owner: "Individual", reason: "24-hour chase to the one person who must confirm their own pay weeks; never Martin." },
  "payslip-confirm-reminder": { decision: "own-item", owner: "Individual / manager in force", reason: "Only the person who must confirm." },
  "automation-exceptions-digest": { decision: "own-item", owner: "Item owner (unknown owner → Cosmin)", reason: "Grouped by item owner; Martin only receives his own items.", borderline: true },
  // CEO-owned.
  narrative_request: { decision: "ceo-owned", owner: "Cosmin (COO narrative) / Martin (CEO response)", reason: "Martin's own CEO response request." },
  board_report: { decision: "ceo-owned", owner: "Leadership", reason: "Board report — CEO-owned output." },
  board_report_blocked: { decision: "ceo-owned", owner: "Martin (CEO)", reason: "CEO's own notice that the weekly board report has not generated (Martin, 1 Jan 2027)." },
  // Informational.
  brand_rtb_summary: { decision: "informational", owner: "Owners", reason: "Board-level RTB summary, no action requested.", borderline: true },
  "team-holiday": { decision: "informational", owner: "Manager + leadership FYI", reason: "Holiday decision notice, not a chase.", borderline: true },
  "team-sickness": { decision: "informational", owner: "Manager + leadership FYI", reason: "Sickness notice, not a chase.", borderline: true },
  "team-holiday-lookahead": { decision: "informational", owner: "Leadership + managers", reason: "Monthly who's-off list." },
  "team-holiday-schedule": { decision: "informational", owner: "Owners", reason: "Holiday schedule FYI." },
  "team-360-admin": { decision: "informational", owner: "Leadership", reason: "360 cycle opened FYI.", borderline: true },
}

export function kindPolicy(kind: string): KindPolicy | undefined {
  return KIND_POLICY[kind]
}

const lower = (e: string) => e.trim().toLowerCase()

/**
 * True when this send must not go to the CEO. `ceoOwned` lets a call site mark
 * the specific send as Martin's own item (e.g. his CEO stage was skipped).
 */
export function ceoChaseBlocked(kind: string, email: string, opts: { ceoOwned?: boolean } = {}): boolean {
  if (lower(email) !== CEO_CHASE_EMAIL) return false
  if (opts.ceoOwned) return false
  return KIND_POLICY[kind]?.decision === "no-ceo"
}

/** Recipients for a kind with the CEO removed where the policy says so. */
export function applyCeoChasePolicy(kind: string, recipients: string[], opts: { ceoOwned?: boolean } = {}): string[] {
  return recipients.filter((r) => r && !ceoChaseBlocked(kind, r, opts))
}

export const TRAINING_LEAD_EMAIL = "ravi@lessthanzerobarbers.com"
export const PEOPLE_LEAD_EMAIL = "luke@lessthanzerobarbers.com"

/**
 * Escalation for training / learning-plan / 1-2-1 follow-up after the barber
 * (actor) and their manager have been chased: Ravi (training/CPD) + Luke
 * (people/HR). Never the CEO, even if he is passed in.
 */
export function trainingChaseEscalationRecipients(): string[] {
  return [TRAINING_LEAD_EMAIL, PEOPLE_LEAD_EMAIL]
}

export const COO_CHASE_EMAIL = "cosmin@lessthanzerobarbers.com"

/**
 * Overdue 1-2-1 escalation (kind team-1-2-1-overdue-escalation): Ravi + Luke +
 * Cosmin (Martin's instruction, 21 Dec 2026). Never the CEO.
 */
export function oneToOneOverdueEscalationRecipients(): string[] {
  return [TRAINING_LEAD_EMAIL, PEOPLE_LEAD_EMAIL, COO_CHASE_EMAIL]
}

/** HR chase recipients: owners + active HR leads, minus the CEO. */
export function hrChaseRecipients(ownerEmails: string[], activeHrLeadEmails: string[]): string[] {
  const set = new Set<string>()
  for (const e of [...ownerEmails, ...activeHrLeadEmails]) if (e) set.add(lower(e))
  set.delete(CEO_CHASE_EMAIL)
  return [...set]
}
