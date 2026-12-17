"use server"

import { revalidatePath } from "next/cache"
import { requirePayAdmin } from "@/lib/access"
import { isIsoDate, dayOfWeek } from "@/lib/rota-shared"
import { generateRun, viewerOf } from "@/lib/taxassist/server"
import { clearSandbox, getStore } from "@/lib/taxassist/store"
import {
  adjustmentBlock,
  approvalBlock,
  approve,
  auditFor,
  decide,
  decideBlock,
  sendDecision,
  TAXASSIST_RECIPIENT,
  TAXASSIST_SEND_FLAG,
  type Adjustment,
} from "@/lib/taxassist/run-shared"

export type ActionState = { ok: boolean; message?: string; error?: string }

const PATH = "/admin/taxassist"
const str = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim()

function weekFrom(fd: FormData): string | null {
  const w = str(fd, "weekEnd")
  return isIsoDate(w) && dayOfWeek(w) === 6 ? w : null
}

async function context() {
  const user = await requirePayAdmin()
  const viewer = viewerOf(user)
  const store = await getStore(user.id)
  return { viewer, store }
}

async function findRun(fd: FormData) {
  const { viewer, store } = await context()
  const key = str(fd, "key")
  const run = (await store.listRuns()).find((r) => r.idempotencyKey === key) ?? null
  return { viewer, store, run }
}

function fail(e: unknown): ActionState {
  return { ok: false, error: e instanceof Error ? e.message : "Something went wrong." }
}

export async function generateNowAction(_: ActionState, fd: FormData): Promise<ActionState> {
  try {
    const { viewer, store } = await context()
    const weekEnd = weekFrom(fd)
    if (!weekEnd) return { ok: false, error: "Pick a pay week (Saturday week ending)." }
    const mode = str(fd, "mode") === "regenerate" ? "regenerate" : "generate"
    const latest = (await store.listRuns()).filter((r) => r.weekEnd === weekEnd).sort((a, b) => b.version - a.version)[0]
    const res = await generateRun({ store, weekEnd, mode, actor: viewer, adjustments: latest?.snapshot.adjustments ?? [] })
    revalidatePath(PATH)
    return res.ok ? { ok: true, message: res.message } : { ok: false, error: res.error }
  } catch (e) {
    return fail(e)
  }
}

export async function addAdjustmentAction(_: ActionState, fd: FormData): Promise<ActionState> {
  try {
    const { viewer, store, run } = await findRun(fd)
    if (!run) return { ok: false, error: "Run not found. Reload the page." }
    if (run.status === "sent" || run.status === "superseded") return { ok: false, error: "Adjust the latest open version." }
    const a = { barberId: Number(str(fd, "barberId")), amount: Number(str(fd, "amount")), reason: str(fd, "reason") }
    const block = adjustmentBlock(viewer, a, run.snapshot)
    if (block) return { ok: false, error: block }
    const adjustment: Adjustment = { ...a, amount: Math.round(a.amount * 100) / 100, reason: a.reason.slice(0, 200), addedBy: viewer.name }
    const res = await generateRun({
      store,
      weekEnd: run.weekEnd,
      mode: "regenerate",
      trigger: "edit",
      actor: viewer,
      adjustments: [...run.snapshot.adjustments, adjustment],
    })
    revalidatePath(PATH)
    return res.ok ? { ok: true, message: `${res.message} Adjustments always create a new version.` } : { ok: false, error: res.error }
  } catch (e) {
    return fail(e)
  }
}

export async function approveAction(_: ActionState, fd: FormData): Promise<ActionState> {
  try {
    const { viewer, store, run } = await findRun(fd)
    if (!run) return { ok: false, error: "Run not found. Reload the page." }
    const opts = { expectedHash: str(fd, "hash"), notes: str(fd, "notes"), overrideReason: str(fd, "override") || null, now: new Date() }
    const block = approvalBlock(run, viewer, opts)
    if (block) {
      await store.audit(auditFor("approve-blocked", run, viewer, opts.now, `Approval of v${run.version} blocked: ${block}`))
      revalidatePath(PATH)
      return { ok: false, error: block }
    }
    const approved = approve(run, viewer, opts)
    await store.saveDecision(approved)
    const override = approved.decision?.override
    await store.audit(
      auditFor(override ? "approved-with-override" : "approved", approved, viewer, opts.now,
        override
          ? `Approved v${run.version} with HR override (${override.materialExceptions} material exception(s), ${override.failedChecks} failed check(s)): ${override.reason}`
          : `Approved v${run.version}.`,
        { notes: opts.notes, override }),
    )
    revalidatePath(PATH)
    return { ok: true, message: `Version ${run.version} approved. Sending stays OFF in preview.` }
  } catch (e) {
    return fail(e)
  }
}

export async function decideAction(_: ActionState, fd: FormData): Promise<ActionState> {
  try {
    const { viewer, store, run } = await findRun(fd)
    if (!run) return { ok: false, error: "Run not found. Reload the page." }
    const kind = str(fd, "kind") === "rejected" ? "rejected" : "changes_requested"
    const notes = str(fd, "notes")
    const block = decideBlock(run, viewer, notes)
    if (block) return { ok: false, error: block }
    const now = new Date()
    const next = decide(run, viewer, kind, notes, now)
    await store.saveDecision(next)
    await store.audit(auditFor(kind === "rejected" ? "rejected" : "changes-requested", next, viewer, now,
      `${kind === "rejected" ? "Rejected" : "Changes requested on"} v${run.version}: ${notes}`, { notes }))
    revalidatePath(PATH)
    return { ok: true, message: kind === "rejected" ? `Version ${run.version} rejected.` : `Changes requested on version ${run.version}. Fix the data, then regenerate.` }
  } catch (e) {
    return fail(e)
  }
}

export async function sendAction(_: ActionState, fd: FormData): Promise<ActionState> {
  try {
    const { viewer, store, run } = await findRun(fd)
    if (!run) return { ok: false, error: "Run not found. Reload the page." }
    const d = sendDecision(run, viewer, { vercelEnv: process.env.VERCEL_ENV, sendFlag: process.env[TAXASSIST_SEND_FLAG] })
    await store.audit(auditFor("send-blocked", run, viewer, new Date(), `Send to ${TAXASSIST_RECIPIENT} blocked (${d.stage}): ${d.reason}`, { stage: d.stage }))
    revalidatePath(PATH)
    return { ok: false, error: `${d.reason} Nothing was sent.` }
  } catch (e) {
    return fail(e)
  }
}

export async function resetSandboxAction(_: ActionState): Promise<ActionState> {
  await requirePayAdmin()
  if (process.env.VERCEL_ENV === "production") return { ok: false, error: "Not available in production." }
  await clearSandbox()
  revalidatePath(PATH)
  return { ok: true, message: "Preview sandbox cleared." }
}
