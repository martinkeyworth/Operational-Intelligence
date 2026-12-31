"use server"

import { revalidatePath } from "next/cache"
import { requireOwner, requireUser } from "@/lib/access"
import { sendEmail } from "@/lib/email"
import { loadPayTimelines } from "@/lib/pay-oversight"
import {
  barberExists,
  latestRequestLogId,
  loginPersonFor,
  recordExternalRequest,
  recordForceSend,
} from "@/lib/pay-confirm-request"
import {
  canForceSendPayRequest,
  runForceSendRequest,
  runLogExternalRequest,
  type ForceSendResult,
  runPayConfirmRequest,
  type ExternalLogResult,
  type RequestResult,
} from "@/lib/pay-confirm-request-shared"

/** Owner-only. Emails ONE person (their own login email) their outstanding individual pay weeks. */
export async function sendPayConfirmationRequest(personId: number): Promise<RequestResult> {
  const user = await requireOwner()
  if (!Number.isInteger(personId) || personId <= 0) return { ok: false, error: "Invalid person." }
  const result = await runPayConfirmRequest({
    isOwner: user.isOwner,
    loadPerson: () => loginPersonFor(personId),
    loadWeeks: async () => (await loadPayTimelines([personId]))[0]?.weeks ?? [],
    send: (m) => sendEmail({ to: m.to, subject: m.subject, html: m.html, kind: m.kind }),
    latestLogId: latestRequestLogId,
  })
  revalidatePath("/pay-oversight")
  revalidatePath(`/people/${personId}`)
  return result
}

/**
 * HR-only override. Sends the standard request email for the person's latest
 * unconfirmed week — even a "Not due — awaiting HR: record payment" week — and
 * records who sent it, for whom, which week and when in hr_audit_log.
 */
export async function forceSendPayConfirmationRequest(personId: number): Promise<ForceSendResult> {
  const user = await requireUser()
  const isHr = canForceSendPayRequest(user)
  if (!isHr) return { ok: false, error: "Only HR can force-send a pay-confirmation request." }
  if (!Number.isInteger(personId) || personId <= 0) return { ok: false, error: "Invalid person." }
  const result = await runForceSendRequest({
    isHr,
    actor: { id: user.id, name: user.name },
    loadPerson: () => loginPersonFor(personId),
    loadWeeks: async () => (await loadPayTimelines([personId]))[0]?.weeks ?? [],
    send: (m) => sendEmail({ to: m.to, subject: m.subject, html: m.html, kind: m.kind }),
    latestLogId: latestRequestLogId,
    record: (e) => recordForceSend(personId, e),
  })
  revalidatePath("/pay-oversight")
  revalidatePath(`/people/${personId}`)
  return result
}

/** Owner-only. Logs a request that was sent outside the app. Sends nothing; changes no pay data. */
export async function logExternalPayConfirmationRequest(personId: number, note: string): Promise<ExternalLogResult> {
  const user = await requireOwner()
  if (!Number.isInteger(personId) || personId <= 0) return { ok: false, error: "Invalid person." }
  const result = await runLogExternalRequest({
    isOwner: user.isOwner,
    actor: { id: user.id, name: user.name },
    note,
    personExists: () => barberExists(personId),
    record: (e) => recordExternalRequest(personId, e.note, e.actor),
  })
  revalidatePath("/pay-oversight")
  revalidatePath(`/people/${personId}`)
  return result
}
