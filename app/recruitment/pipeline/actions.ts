"use server"

import { revalidatePath } from "next/cache"
import { sql } from "drizzle-orm"
import { db } from "@/lib/db"
import { requireDashboard } from "@/lib/access"
import { audit } from "@/lib/hr-audit"
import {
  EMPLOYMENT_TYPES,
  TEMPLATE_VERSION,
  approvalHash,
  canMarkSent,
  canTransition,
  classifyReply,
  isApprover,
  isCandidateType,
  isPipelineStage,
  planOnboarding,
  renderOutreach,
  type EmploymentType,
  type HireDetails,
} from "@/lib/recruitment/pipeline-shared"
import { loadApprovals, loadHireDetails, loadPipeline, pipelineWriteBlock } from "@/lib/recruitment/store"

export type PipelineActionState = { ok: boolean; message: string } | null

const fail = (message: string): PipelineActionState => ({ ok: false, message })
const PATH = "/recruitment/pipeline"

async function candidateById(id: number) {
  const { candidates } = await loadPipeline()
  return candidates.find((c) => c.id === id) ?? null
}

function intField(fd: FormData, k: string): number | null {
  const v = String(fd.get(k) ?? "").trim()
  if (!v) return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}
const textField = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim() || null

export async function moveStage(_: PipelineActionState, fd: FormData): Promise<PipelineActionState> {
  const user = await requireDashboard()
  const block = await pipelineWriteBlock()
  if (block) return fail(block)
  const id = intField(fd, "candidateId")
  const to = String(fd.get("to") ?? "")
  const c = id ? await candidateById(id) : null
  if (!c || !isPipelineStage(to)) return fail("Unknown candidate or stage.")
  if (!canTransition(c.stage, to)) return fail(`${c.stage} cannot move to ${to}.`)
  await db.execute(sql`update recruitment_candidates set pipeline_stage = ${to}, stage_changed_at = now(),
    updated_at = now() where id = ${c.id}`)
  await audit({ barberId: null, entity: "recruitment_candidate", entityId: c.id, action: "stage-changed",
    summary: `${c.name}: ${c.stage} -> ${to}`, actor: { id: user.id, name: user.name } })
  revalidatePath(PATH)
  return { ok: true, message: `${c.name} moved to ${to}.` }
}

/** Candidate type picks the From mailbox. HR only; blank clears it. Never inferred. */
export async function setCandidateType(fd: FormData): Promise<void> {
  const user = await requireDashboard()
  if (!user.isOwner && !user.isHrLead) return
  if (await pipelineWriteBlock()) return
  const id = intField(fd, "candidateId")
  const c = id ? await candidateById(id) : null
  const raw = String(fd.get("candidateType") ?? "")
  if (!c || (raw && !isCandidateType(raw))) return
  const type = raw || null
  if (type === c.candidateType) return
  await db.execute(sql`update recruitment_candidates set candidate_type = ${type}, updated_at = now() where id = ${c.id}`)
  await audit({ barberId: null, entity: "recruitment_candidate", entityId: c.id, action: "type-changed",
    summary: `${c.name}: type ${c.candidateType ?? "not set"} -> ${type ?? "not set"}`, actor: { id: user.id, name: user.name } })
  revalidatePath(PATH)
}

export async function recordReply(_: PipelineActionState, fd: FormData): Promise<PipelineActionState> {
  const user = await requireDashboard()
  const block = await pipelineWriteBlock()
  if (block) return fail(block)
  const id = intField(fd, "candidateId")
  const c = id ? await candidateById(id) : null
  const to = classifyReply(String(fd.get("reply") ?? ""))
  if (!c) return fail("Unknown candidate.")
  if (!to) return fail("Reply must contain INTERESTED or NOT INTERESTED.")
  if (!canTransition(c.stage, to)) return fail(`${c.stage} cannot move to ${to}.`)
  await db.execute(sql`update recruitment_candidates set pipeline_stage = ${to}, stage_changed_at = now(),
    updated_at = now() where id = ${c.id}`)
  await audit({ barberId: null, entity: "recruitment_candidate", entityId: c.id, action: "reply-recorded",
    summary: `${c.name} replied ${to}`, actor: { id: user.id, name: user.name } })
  revalidatePath(PATH)
  return { ok: true, message: to === "Interested" ? `${c.name} is Interested — Luke or Cosmin to book a short call.` : `${c.name} is Not interested — no chase.` }
}

export async function approveOutreach(_: PipelineActionState, fd: FormData): Promise<PipelineActionState> {
  const user = await requireDashboard()
  if (!isApprover(user.email)) return fail("Only Martin can approve outreach messages.")
  const block = await pipelineWriteBlock()
  if (block) return fail(block)
  const id = intField(fd, "candidateId")
  const c = id ? await candidateById(id) : null
  if (!c) return fail("Unknown candidate.")
  if (!c.handle || !c.channel) return fail("Add the candidate's handle and channel before approving.")
  const r = renderOutreach({ name: c.name, workLiked: c.workLiked ?? "", shop: c.shop, channel: c.channel }, c.candidateType)
  if (!r.ok) return fail(r.reason)
  const recipient = { candidateId: c.id, channel: c.channel, handle: c.handle, fromMailbox: r.route.fromAddress }
  const hash = approvalHash(recipient, r.text)
  await db.execute(sql`insert into recruitment_outreach_approvals
    (candidate_id, channel, handle, from_mailbox, message_text, template_version, approval_hash, approved_by_user_id, approved_by_email)
    values (${c.id}, ${c.channel}, ${c.handle}, ${r.route.fromAddress}, ${r.text}, ${TEMPLATE_VERSION}, ${hash}, ${user.id}, ${user.email.toLowerCase()})`)
  await audit({ barberId: null, entity: "recruitment_outreach", entityId: c.id, action: "approved",
    summary: `Martin approved outreach to ${c.name} via ${c.channel} from ${r.route.fromAddress}`, detail: { hash, fromMailbox: r.route.fromAddress },
    actor: { id: user.id, name: user.name } })
  revalidatePath(PATH)
  return { ok: true, message: `Approved the exact message to ${c.name}.` }
}

/** Records that a human sent the approved message. This app never sends it. */
export async function markOutreachSent(_: PipelineActionState, fd: FormData): Promise<PipelineActionState> {
  const user = await requireDashboard()
  const block = await pipelineWriteBlock()
  if (block) return fail(block)
  const id = intField(fd, "candidateId")
  const c = id ? await candidateById(id) : null
  if (!c || !c.handle || !c.channel) return fail("Unknown candidate or missing contact details.")
  const r = renderOutreach({ name: c.name, workLiked: c.workLiked ?? "", shop: c.shop, channel: c.channel }, c.candidateType)
  if (!r.ok) return fail(r.reason)
  const latest = (await loadApprovals(c.id)).find((a) => !a.revokedAt && !a.sentAt) ?? null
  const check = canMarkSent({
    approval: latest,
    recipient: { candidateId: c.id, channel: c.channel, handle: c.handle, fromMailbox: r.route.fromAddress },
    text: r.text,
    stage: c.stage,
    candidateType: c.candidateType,
  })
  if (!check.ok) return fail(check.reason)
  await db.execute(sql`update recruitment_outreach_approvals set sent_at = now(), sent_by_user_id = ${user.id}
    where id = ${check.approvalId} and sent_at is null and revoked_at is null`)
  await audit({ barberId: null, entity: "recruitment_outreach", entityId: c.id, action: "marked-sent",
    summary: `Outreach to ${c.name} marked sent (approval ${check.approvalId})`, actor: { id: user.id, name: user.name } })
  revalidatePath(PATH)
  return { ok: true, message: `Marked sent for ${c.name}.` }
}

export async function saveHireAndOnboard(_: PipelineActionState, fd: FormData): Promise<PipelineActionState> {
  const user = await requireDashboard()
  if (!user.isOwner && !user.isHrLead) return fail("Only HR (Martin, Cosmin, Luke) can start onboarding.")
  const block = await pipelineWriteBlock()
  if (block) return fail(block)
  const id = intField(fd, "candidateId")
  const c = id ? await candidateById(id) : null
  if (!c) return fail("Unknown candidate.")
  if (c.personnelBarberId) return fail(`A personnel record already exists (#${c.personnelBarberId}).`)
  const et = textField(fd, "employmentType")
  const d: HireDetails = {
    jobRole: textField(fd, "jobRole"),
    siteId: intField(fd, "siteId"),
    managerUserId: textField(fd, "managerUserId"),
    email: textField(fd, "email"),
    emergencyContactName: textField(fd, "emergencyContactName"),
    emergencyContactPhone: textField(fd, "emergencyContactPhone"),
    startDate: textField(fd, "startDate"),
    employmentType: et && (EMPLOYMENT_TYPES as readonly string[]).includes(et) ? (et as EmploymentType) : null,
    barberSplitPct: intField(fd, "barberSplitPct"),
    careerPath: textField(fd, "careerPath"),
  }
  const plan = planOnboarding(c.name, c.stage, d)
  await db.execute(sql`insert into recruitment_hire_details (candidate_id, job_role, site_id, manager_user_id, email,
      emergency_contact_name, emergency_contact_phone, start_date, employment_type, barber_split_pct, career_path, updated_by_user_id)
    values (${c.id}, ${d.jobRole}, ${d.siteId}, ${d.managerUserId}, ${d.email}, ${d.emergencyContactName},
      ${d.emergencyContactPhone}, ${d.startDate}, ${d.employmentType}, ${d.barberSplitPct}, ${d.careerPath}, ${user.id})
    on conflict (candidate_id) do update set job_role = excluded.job_role, site_id = excluded.site_id,
      manager_user_id = excluded.manager_user_id, email = excluded.email,
      emergency_contact_name = excluded.emergency_contact_name, emergency_contact_phone = excluded.emergency_contact_phone,
      start_date = excluded.start_date, employment_type = excluded.employment_type,
      barber_split_pct = excluded.barber_split_pct, career_path = excluded.career_path,
      updated_at = now(), updated_by_user_id = excluded.updated_by_user_id`)
  if (!plan.ok) {
    revalidatePath(PATH)
    return fail(`Saved what you entered. ${plan.reason}${plan.errors.length ? " " + plan.errors.join(" ") : ""}`)
  }
  const b = plan.barber
  const created = (await db.execute(sql`insert into barbers (name, site_id, role, manager_user_id, start_date,
      emergency_contact_name, emergency_contact_phone, barber_pct, is_apprentice, active)
    values (${b.name}, ${b.siteId}, ${b.role}, ${b.managerUserId}, ${b.startDate}, ${b.emergencyContactName},
      ${b.emergencyContactPhone}, ${b.barberPct}, false, false) returning id`)) as unknown as { rows: { id: number }[] }
  const barberId = Number(created.rows[0].id)
  await db.execute(sql`update recruitment_candidates set personnel_barber_id = ${barberId}, updated_at = now() where id = ${c.id}`)
  await audit({ barberId, entity: "barber", entityId: barberId, action: "created-from-recruitment",
    summary: `Personnel record started for ${b.name} (inactive, onboarding)`,
    detail: { candidateId: c.id, missing: plan.missing }, actor: { id: user.id, name: user.name } })
  revalidatePath(PATH)
  return { ok: true, message: `Personnel record #${barberId} started (inactive). Still missing: ${plan.missing.length ? plan.missing.join(", ") : "nothing"}.` }
}

export async function loadHireDetailsAction(candidateId: number) {
  await requireDashboard()
  return loadHireDetails(candidateId)
}
