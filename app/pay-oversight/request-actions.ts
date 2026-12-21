"use server"

import { revalidatePath } from "next/cache"
import { requireOwner } from "@/lib/access"
import { sendEmail } from "@/lib/email"
import { loadPayTimelines } from "@/lib/pay-oversight"
import { barberExists, latestRequestLogId, loginPersonFor, recordExternalRequest } from "@/lib/pay-confirm-request"
import {
  runLogExternalRequest,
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
