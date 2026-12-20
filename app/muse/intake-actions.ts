"use server"

import { revalidatePath } from "next/cache"
import { requireUser } from "@/lib/access"
import { DISABLED_MESSAGE, MAX_BODY_BYTES, type IntakeError } from "@/lib/muse/intake-shared"
import { handleCreateToken, handleExport, handlePasteSubmission, type ExportBundle } from "@/lib/muse/intake-handler-shared"
import { intakeDeps, intakeStore, viewerFor } from "@/lib/muse/intake-server"

async function leader() {
  const user = await requireUser()
  return user.canViewDashboard ? user : null
}

const DENIED = "Only leadership can use Muse intake."

export async function exportFactPack(): Promise<{ ok: true; bundle: ExportBundle } | { ok: false; message: string }> {
  const user = await leader()
  if (!user) return { ok: false, message: DENIED }
  return handleExport(viewerFor(user), await intakeDeps(), Date.now())
}

export async function createIntakeToken(): Promise<{ ok: true; token: string; expiresAt: string } | { ok: false; message: string }> {
  const user = await leader()
  if (!user) return { ok: false, message: DENIED }
  const r = await handleCreateToken(viewerFor(user), await intakeDeps(), Date.now())
  if (r.ok) revalidatePath("/muse")
  return r.ok ? { ok: true, token: r.token, expiresAt: r.expiresAt } : r
}

export async function revokeIntakeToken(id: string): Promise<{ ok: boolean; message?: string }> {
  const user = await leader()
  if (!user) return { ok: false, message: DENIED }
  if (typeof id !== "string" || id.length > 64) return { ok: false, message: "Token not found." }
  const store = await intakeStore()
  if (!store) return { ok: false, message: DISABLED_MESSAGE }
  const tok = await store.getToken(id)
  if (!tok || (tok.issuerUserId !== user.id && !user.isOwner)) return { ok: false, message: "Token not found." }
  const ok = await store.revokeToken(id, user.id, Date.now())
  revalidatePath("/muse")
  return ok ? { ok } : { ok, message: "Token is already used or revoked." }
}

export type PasteResult = { ok: true; draftId: string; duplicate: boolean } | { ok: false; message: string; errors?: IntakeError[] }

export async function submitMuseJson(raw: string): Promise<PasteResult> {
  const user = await leader()
  if (!user) return { ok: false, message: DENIED }
  if (typeof raw !== "string" || Buffer.byteLength(raw) > MAX_BODY_BYTES) return { ok: false, message: "Submission is too large." }
  const r = await handlePasteSubmission(raw, viewerFor(user), await intakeDeps(), Date.now())
  if (r.ok) revalidatePath("/muse")
  return r.ok ? { ok: true, draftId: r.draftId, duplicate: r.duplicate } : { ok: false, message: r.message, errors: r.errors }
}

export async function decideMuseDraft(id: string, decision: "approved" | "rejected"): Promise<{ ok: boolean; message?: string }> {
  const user = await leader()
  if (!user) return { ok: false, message: DENIED }
  if (decision !== "approved" && decision !== "rejected") return { ok: false, message: "Unknown decision." }
  if (typeof id !== "string" || id.length > 64) return { ok: false, message: "Submission not found." }
  const store = await intakeStore()
  if (!store) return { ok: false, message: DISABLED_MESSAGE }
  const r = await store.decide(id, decision, { userId: user.id, name: user.name }, Date.now())
  revalidatePath("/muse")
  return r.ok ? { ok: true } : { ok: false, message: r.reason }
}
