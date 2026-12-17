"use server"

import { revalidatePath } from "next/cache"
import { requireUser } from "@/lib/access"
import {
  approveProposal,
  canApprove,
  canGeneratePack,
  canImportMinutes,
  editProposal,
  editableFields,
  generatePack,
  parseSubmission,
  payloadFromMinutesText,
  rejectProposal,
  submitMinutes,
  visibleProposals,
} from "@/lib/raid/loop-shared"
import { insertPack, insertSubmission, loadLoop, updateProposal } from "@/lib/raid/loop-store"
import { weekOf } from "@/lib/raid/meeting-shared"
import { loadMeetings } from "@/lib/raid/meeting-store"
import { meetingWriteBlock } from "@/lib/raid/schema"
import { insertItem, loadRaid, persistDelta } from "@/lib/raid/store"

export type LoopActionState = { ok: boolean; message?: string; error?: string; details?: string[] }

const s = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim()
const notSaved = (block: string, message: string): LoopActionState => ({ ok: false, message, error: `All checks passed, but nothing was saved. ${block}` })

async function context() {
  const user = await requireUser()
  const raid = await loadRaid()
  const meet = await loadMeetings(raid.items)
  const loop = await loadLoop(raid.items, meet.meetings)
  return { user, raid, meet, loop }
}

export async function generatePackAction(_p: LoopActionState, fd: FormData): Promise<LoopActionState> {
  const { user, raid, meet, loop } = await context()
  if (!canGeneratePack(user)) return { ok: false, error: "Only Martin or Cosmin can generate the agenda pack." }
  const week = s(fd, "weekOf") || weekOf(Date.now())
  const last = meet.meetings.filter((m) => m.heldAt && m.weekOf < week).sort((a, b) => (a.weekOf < b.weekOf ? 1 : -1))[0]
  const r = generatePack(raid.items, loop.state.packs, {
    nowMs: Date.now(), weekOf: week, lastHeldAt: last?.heldAt ?? null, source: raid.source, origin: "app", actor: user.name, onBehalfOf: user.name,
    dismissedPairs: last?.dismissedDuplicates,
  })
  if (!r.ok) return { ok: false, error: r.error }
  const { pack } = r.value
  const summary = `${pack.id} (${pack.timeliness}${pack.supersedes ? `, supersedes ${pack.supersedes}` : ""}), ${pack.ownerRequests.length} owner requests.`
  const block = await meetingWriteBlock()
  if (block) return notSaved(block, `Would create ${summary}`)
  await insertPack(pack, r.value.audit)
  revalidatePath("/raid", "layout")
  return { ok: true, message: `Generated ${summary}` }
}

export async function importMinutesAction(_p: LoopActionState, fd: FormData): Promise<LoopActionState> {
  const { user, loop } = await context()
  if (!canImportMinutes(user)) return { ok: false, error: "Only Cosmin, Martin or Mario can import minutes." }
  const packId = s(fd, "packId")
  const text = s(fd, "minutes")
  const submissionId = s(fd, "submissionId") || `import-${packId}-${user.name}`.toLowerCase()
  const parsed = parseSubmission(payloadFromMinutesText(text, packId, submissionId, user.name), loop.state.packs, null)
  if (!parsed.ok) return { ok: false, error: parsed.error }
  const r = submitMinutes(loop.state, parsed.value, { channel: "import", source: "in-app", submittedVia: "RAID app import", actor: user.name, nowMs: Date.now() })
  if (!r.ok) return { ok: false, error: r.error }
  const v = r.value
  const details = [
    ...v.created.map((p) => `New pending: ${p.kind} ${p.ref ?? p.fields.title ?? ""}`.trim()),
    ...v.originals.filter((o) => !v.created.some((c) => c.id === o.id)).map((o) => `Already proposed as ${o.id} (${o.status})`),
    ...parsed.value.rejected.map((x) => `Skipped ${x.path}: ${x.error}`),
  ]
  const summary = v.replay ? "Same submission already received; returned the original proposals." : `${v.created.length} pending proposal(s) for approval. The RAID log is unchanged.`
  const block = await meetingWriteBlock()
  if (block) return { ...notSaved(block, `Would record: ${summary}`), details }
  const sub = v.state.submissions.find((x) => x.source === "in-app" && x.externalId === submissionId)!
  await insertSubmission(sub, v.created, v.state.audit.at(-1)!, v.replay)
  revalidatePath("/raid", "layout")
  return { ok: true, message: summary, details }
}

async function guardProposal(id: string) {
  const ctx = await context()
  const p = visibleProposals(ctx.user, ctx.loop.state).find((x) => x.id === id)
  return { ...ctx, p }
}

export async function approveProposalAction(_p: LoopActionState, fd: FormData): Promise<LoopActionState> {
  const { user, raid, meet, loop, p } = await guardProposal(s(fd, "id"))
  if (!p) return { ok: false, error: "Proposal not found." }
  if (!canApprove(user, p, raid.items, Date.now())) return { ok: false, error: "You can't approve this proposal." }
  const r = approveProposal(loop.state, p.id, {
    meeting: meet.meetings.find((m) => m.weekOf === p.weekOf) ?? null, items: raid.items, approver: user, nowMs: Date.now(), createAnyway: s(fd, "createAnyway") === "1",
  })
  if (!r.ok) return { ok: false, error: r.error }
  const { proposal, before, after, draft } = r.value
  const block = await meetingWriteBlock()
  if (block) return notSaved(block, `Would apply: ${proposal.changed}.`)
  if (before && after) await persistDelta(before, after)
  let resultRef = proposal.resultRef
  if (draft) resultRef = `#${await insertItem(draft, user.name)}`
  await updateProposal({ ...proposal, resultRef }, r.value.state.audit.at(-1)!)
  revalidatePath("/raid", "layout")
  return { ok: true, message: `Approved: ${proposal.changed}.` }
}

export async function rejectProposalAction(_p: LoopActionState, fd: FormData): Promise<LoopActionState> {
  const { user, raid, loop, p } = await guardProposal(s(fd, "id"))
  if (!p) return { ok: false, error: "Proposal not found." }
  if (!canApprove(user, p, raid.items, Date.now())) return { ok: false, error: "You can't reject this proposal." }
  const r = rejectProposal(loop.state, p.id, user.name, s(fd, "reason"), Date.now())
  if (!r.ok) return { ok: false, error: r.error }
  const block = await meetingWriteBlock()
  if (block) return notSaved(block, "Would reject and keep the record with your reason.")
  await updateProposal(r.value.proposal, r.value.state.audit.at(-1)!)
  revalidatePath("/raid", "layout")
  return { ok: true, message: "Rejected. The proposal stays on record with your reason." }
}

export async function editProposalAction(_p: LoopActionState, fd: FormData): Promise<LoopActionState> {
  const { user, raid, loop, p } = await guardProposal(s(fd, "id"))
  if (!p) return { ok: false, error: "Proposal not found." }
  if (!canApprove(user, p, raid.items, Date.now())) return { ok: false, error: "You can't edit this proposal." }
  const patch: Record<string, string> = {}
  for (const f of editableFields(p.kind)) {
    const v = fd.get(`f_${f}`)
    if (v != null && String(v).trim() !== (p.fields[f] ?? "")) patch[f] = String(v).trim()
  }
  if (!Object.keys(patch).length) return { ok: false, error: "Nothing changed." }
  const r = editProposal(loop.state, p.id, patch, user.name, Date.now())
  if (!r.ok) return { ok: false, error: r.error }
  const block = await meetingWriteBlock()
  if (block) return notSaved(block, `Would save edits to ${Object.keys(patch).join(", ")} (original kept).`)
  await updateProposal(r.value.proposal, r.value.state.audit.at(-1)!)
  revalidatePath("/raid", "layout")
  return { ok: true, message: "Edited. The original submission is kept alongside." }
}
