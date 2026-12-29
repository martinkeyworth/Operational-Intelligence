/**
 * Pure builder for the audit record written whenever a weekly confirmation is
 * made (marketing week, training week, site week).
 *
 * Every record carries: who confirmed, when, which email trigger fired (or an
 * explicit "none"), and the actual recipients taken from email_log — never
 * from the routing map, so the audit shows what really went out.
 */

import { ukDate } from "@/lib/dates-shared"

export type ConfirmationKind = "marketing-week" | "training-week" | "site-week"

export type SentEmail = { kind: string; recipient: string; status: string }

export type ConfirmationAuditInput = {
  kind: ConfirmationKind
  entityId: string
  weekEnding: string
  confirmer: { id: string | null; name: string; email: string }
  confirmedAt: Date
  /** The trigger that ran after the confirmation, or null when none ran. */
  trigger: string | null
  emails: SentEmail[]
}

export type ConfirmationAuditRecord = {
  entity: "confirmation"
  entityId: string
  action: "confirmed"
  summary: string
  detail: {
    confirmationKind: ConfirmationKind
    weekEnding: string
    confirmerName: string
    confirmerEmail: string
    confirmedAt: string
    emailTrigger: string
    emailRecipients: string[]
    emailKinds: string[]
    emailFailures: string[]
  }
}

export const NO_EMAIL_TRIGGER = "none"

export function buildConfirmationAudit(input: ConfirmationAuditInput): ConfirmationAuditRecord {
  const sent = input.emails.filter((e) => e.status === "sent")
  const recipients = [...new Set(sent.map((e) => e.recipient.toLowerCase()))].sort()
  const failures = [...new Set(input.emails.filter((e) => e.status !== "sent").map((e) => e.recipient.toLowerCase()))].sort()
  const kinds = [...new Set(input.emails.map((e) => e.kind))].sort()
  const trigger = input.trigger ?? NO_EMAIL_TRIGGER
  const emailPart =
    input.emails.length === 0
      ? trigger === NO_EMAIL_TRIGGER
        ? "no email triggered"
        : `${trigger} ran, no email sent`
      : `${trigger} emailed ${recipients.join(", ") || "nobody"}${failures.length ? ` (failed: ${failures.join(", ")})` : ""}`
  return {
    entity: "confirmation",
    entityId: `${input.kind}:${input.entityId}`,
    action: "confirmed",
    summary: `${input.confirmer.name} confirmed ${input.kind} w/e ${ukDate(input.weekEnding)}; ${emailPart}`,
    detail: {
      confirmationKind: input.kind,
      weekEnding: input.weekEnding,
      confirmerName: input.confirmer.name,
      confirmerEmail: input.confirmer.email.toLowerCase(),
      confirmedAt: input.confirmedAt.toISOString(),
      emailTrigger: trigger,
      emailRecipients: recipients,
      emailKinds: kinds,
      emailFailures: failures,
    },
  }
}
