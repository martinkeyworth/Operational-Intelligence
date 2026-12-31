"use server"

import { db } from "@/lib/db"
import {
  sites,
  barbers,
  actions,
  siteConfirmations,
  marketingConfirmations,
  sublettingTakings,
  trainingWeeks,
  weeklyTakings,
  user,
} from "@/lib/db/schema"
import { and, eq, sql } from "drizzle-orm"
import { revalidatePath } from "next/cache"
import { setBarberNoShowsPaid } from "@/lib/daily-takings"
import { normalizeSiteName } from "@/lib/brands"
import {
  getManagedSiteIds,
  requireDashboard,
  requireDataEntry,
  requireSiteAccess,
  requireAreaLead,
} from "@/lib/access"
import { audit } from "@/lib/hr-audit"
import { clearanceAuditRecord, decideStandardConfirm } from "@/lib/confirm-exceptions-shared"
import { insertClearance, loadActiveOverride, siteManagerUserIds } from "@/lib/confirm-exceptions"
import { SUBLET_WEEKLY_TARGET } from "@/lib/subletting-config"
import { fmtWeekLong, fmtGBP } from "@/lib/format"
import { defaultOwnerEmailForAction } from "@/lib/area-owners"
import {
  buildAttestation,
  checkAttestation,
  checkSiteConfirmSubletting,
  parseSublettingInput,
  sublettingEntryFor,
} from "@/lib/confirmation-rules-shared"
import { confirmationWriteBlock } from "@/lib/confirmation-store"
import { emailsSentSince, recordConfirmationAudit } from "@/lib/confirmation-audit"
import { canConfirmAreaWeek } from "@/lib/lead-routing-shared"
import { currentSiteWeekValues, reattestSiteWeek, recordAttestationAudited } from "@/lib/reattestation"
import { siteWeekKey } from "@/lib/reattestation-shared"
import { kpiActionDueDate } from "@/lib/closed-loop-shared"
import { checkSmart, joinDoneWhen, smartError } from "@/lib/action-smart-shared"
import { cleanEntryType } from "@/lib/raid-entry-shared"
import { getSiteRtbTarget } from "@/lib/data"

/**
 * Resolve the default owner for an action into a { id, name } record, using the
 * leadership ownership matrix plus keyword routing (e.g. "apprentice" → Ravi,
 * "lease/property" → Cosmin). Falls back to the function-area mapping when no
 * keyword matches. Returns null if the mapped user can't be found.
 */
async function resolveDefaultOwner(
  functionArea: string,
  title?: string | null,
  description?: string | null,
): Promise<{ id: string; name: string } | null> {
  const email = defaultOwnerEmailForAction({ functionArea, title, description })
  const [owner] = await db
    .select({ id: user.id, name: user.name })
    .from(user)
    .where(eq(user.email, email))
  return owner ?? null
}

/**
 * Ensure a single open action exists for a given title/function area, or
 * resolve (close) it when the underlying KPI recovers. Used by the capacity,
 * RTB, subletting and training KPIs to auto-raise red actions.
 */
async function syncKpiAction(opts: {
  open: boolean
  title: string
  functionArea: string
  siteId: number
  owner: string
  description: string
  priority?: string
}) {
  const existing = await db
    .select({ id: actions.id })
    .from(actions)
    .where(
      and(eq(actions.title, opts.title), eq(actions.functionArea, opts.functionArea)),
    )

  if (opts.open) {
    // Auto-raised KPI reds are owned by the area's default lead so they land
    // with the accountable person (and match reliably in the daily red email).
    const defaultOwner = await resolveDefaultOwner(
      opts.functionArea,
      opts.title,
      opts.description,
    )
    // Weekly KPI actions fall due the following Monday so the overdue sweep
    // (and its COO-only escalation) can fire.
    const kpiDue = kpiActionDueDate(new Date().toISOString().slice(0, 10))
    if (existing.length === 0) {
      await db.insert(actions).values({
        dueDate: kpiDue,
        title: opts.title,
        description: opts.description,
        functionArea: opts.functionArea,
        siteId: opts.siteId,
        owner: defaultOwner?.name ?? opts.owner,
        ownerUserId: defaultOwner?.id ?? null,
        priority: opts.priority ?? "High",
        status: "Open",
        rag: "red",
        // KPI-driven reds are pinned so the auto-RAG engine keeps them red
        // until the underlying KPI recovers (which closes the action below).
        ragOverride: "red",
        escalated: false,
      })
    } else {
      await db
        .update(actions)
        .set({
          description: opts.description,
          rag: "red",
          ragOverride: "red",
          status: "Open",
          dueDate: sql`coalesce(${actions.dueDate}, ${kpiDue}::date)`,
        })
        .where(eq(actions.id, existing[0].id))
    }
  } else if (existing.length > 0) {
    await db
      .update(actions)
      .set({ status: "Closed", rag: "green", ragOverride: "green" })
      .where(eq(actions.id, existing[0].id))
  }
}

async function requireUser() {
  return requireDashboard()
}

export async function createSite(formData: FormData) {
  await requireUser()
  const name = String(formData.get("name") ?? "").trim()
  const location = String(formData.get("location") ?? "").trim()
  const brand = String(formData.get("brand") ?? "").trim() || "Less Than Zero"
  const region = String(formData.get("region") ?? "").trim() || null
  const managerName = String(formData.get("managerName") ?? "").trim() || null
  const headcount = Number(formData.get("headcount") ?? 0) || 0
  const siteType = String(formData.get("siteType") ?? "barbershop").trim()
  const chairCapacity = Number(formData.get("chairCapacity") ?? 0) || 0
  const chairs = Number(formData.get("chairs") ?? 0) || 0
  const learnerCapacity = Number(formData.get("learnerCapacity") ?? 0) || 0
  const apprenticeCapacity = Number(formData.get("apprenticeCapacity") ?? 0) || 0
  if (!name || !location) throw new Error("Name and location are required")

  await db.insert(sites).values({
    name,
    location,
    brand,
    region,
    managerName,
    headcount,
    siteType: siteType === "training" ? "training" : "barbershop",
    chairCapacity,
    chairs,
    learnerCapacity,
    apprenticeCapacity,
    monthlyTarget: "0",
    rag: "green",
  })
  revalidatePath("/sites")
  revalidatePath("/")
}

/** Edit a site's core record (name, manager, headcount, capacity). */
export async function editSite(formData: FormData) {
  await requireUser()
  const id = Number(formData.get("id"))
  if (!id) throw new Error("Missing site id")
  const name = String(formData.get("name") ?? "").trim()
  const location = String(formData.get("location") ?? "").trim()
  const brand = String(formData.get("brand") ?? "").trim() || "Less Than Zero"
  const region = String(formData.get("region") ?? "").trim() || null
  const managerName = String(formData.get("managerName") ?? "").trim() || null
  const headcount = Number(formData.get("headcount") ?? 0) || 0
  const siteType = String(formData.get("siteType") ?? "barbershop").trim()
  const chairCapacity = Number(formData.get("chairCapacity") ?? 0) || 0
  const chairs = Number(formData.get("chairs") ?? 0) || 0
  const learnerCapacity = Number(formData.get("learnerCapacity") ?? 0) || 0
  const apprenticeCapacity = Number(formData.get("apprenticeCapacity") ?? 0) || 0
  if (!name || !location) throw new Error("Name and location are required")

  await db
    .update(sites)
    .set({
      name,
      location,
      brand,
      region,
      managerName,
      headcount,
      siteType: siteType === "training" ? "training" : "barbershop",
      chairCapacity,
      chairs,
      learnerCapacity,
      apprenticeCapacity,
    })
    .where(eq(sites.id, id))
  revalidatePath("/sites")
  revalidatePath(`/sites/${id}`)
  revalidatePath("/")
}

/** If the week's collection is now complete, push the weekly cadence forward
 *  (analysis → COO request → CEO request → board report). Dynamically imported
 *  to avoid pulling the heavy workflow module into this action's load path, and
 *  wrapped so a failure never blocks the confirmation. */
async function advanceCadenceIfComplete(weekEnding: string): Promise<string | null> {
  try {
    const { getSubmissionStatus } = await import("@/lib/submissions")
    const status = await getSubmissionStatus(weekEnding)
    if (!status.complete) return null
    const { advanceWeeklyCadence } = await import("@/lib/weekly-workflow")
    await advanceWeeklyCadence(weekEnding)
    return "weekly-cadence-advance"
  } catch (err) {
    console.error("advanceWeeklyCadence after site confirm failed:", err)
    return "weekly-cadence-advance (failed)"
  }
}

// Mario's weekly sign-off that all social/marketing activity across every site
// + HR + Training has been reviewed. Site managers/leads ENTER their figures;
// this separate confirm step is what clears Marketing on the submissions board.
export async function confirmMarketingWeek(formData: FormData) {
  // Gated to the Marketing/social lead (Mario) or an owner.
  const actor = await requireAreaLead("Marketing")
  if (!canConfirmAreaWeek(actor, "Marketing")) {
    throw new Error("Only the Marketing lead (Mario) or an owner can confirm the Marketing week")
  }
  const weekEnding = String(formData.get("weekEnding"))
  if (!weekEnding) throw new Error("Missing week")

  const existing = await db
    .select({ id: marketingConfirmations.id })
    .from(marketingConfirmations)
    .where(eq(marketingConfirmations.weekEnding, weekEnding))

  const values = {
    confirmed: true,
    confirmedBy: actor.email,
    confirmedByName: actor.name || actor.email,
    notes: String(formData.get("notes") ?? "").trim() || null,
    confirmedAt: new Date(),
  }

  if (existing.length > 0) {
    await db
      .update(marketingConfirmations)
      .set(values)
      .where(eq(marketingConfirmations.id, existing[0].id))
  } else {
    await db.insert(marketingConfirmations).values({ weekEnding, ...values })
  }

  await recordConfirmationAudit({
    kind: "marketing-week",
    entityId: weekEnding,
    weekEnding,
    confirmer: { id: actor.id, name: actor.name || actor.email, email: actor.email },
    confirmedAt: values.confirmedAt,
    trigger: null,
    emails: [],
  })

  revalidatePath("/functions/Marketing")
  revalidatePath("/reports/submissions")
  revalidatePath("/")
}

// Explicitly confirm a training site's weekly throughput. Entering the figures
// (saveTrainingWeek) is separate from confirming them — a site only counts as
// "done" for the weekly submission/escalation flow once confirmed here.
export async function confirmTrainingWeek(formData: FormData) {
  const siteId = Number(formData.get("siteId"))
  // Only the training site's manager (or a dashboard user) may confirm it.
  const user = await requireSiteAccess(siteId)
  const weekEnding = String(formData.get("weekEnding"))
  if (!siteId || !weekEnding) throw new Error("Missing site or week")

  const existing = await db
    .select({ id: trainingWeeks.id })
    .from(trainingWeeks)
    .where(
      and(
        eq(trainingWeeks.siteId, siteId),
        eq(trainingWeeks.weekEnding, weekEnding),
      ),
    )
  // Must enter the figures before confirming them.
  if (existing.length === 0)
    throw new Error("Enter this week's training figures before confirming")

  const trainingConfirmedAt = new Date()
  await db
    .update(trainingWeeks)
    .set({
      confirmed: true,
      confirmedBy: user.name || user.email,
      confirmedAt: trainingConfirmedAt,
    })
    .where(eq(trainingWeeks.id, existing[0].id))

  await recordConfirmationAudit({
    kind: "training-week",
    entityId: `${siteId}:${weekEnding}`,
    weekEnding,
    confirmer: { id: user.id, name: user.name || user.email, email: user.email },
    confirmedAt: trainingConfirmedAt,
    trigger: null,
    emails: [],
  })

  revalidatePath("/functions/Training/input")
  revalidatePath("/sites")
  revalidatePath(`/sites/${siteId}`)
  revalidatePath("/")
}


/**
 * Manually raise a new action/risk on the register. This is the human entry
 * point that complements the KPI-driven auto-raised actions. Captures title,
 * area, scope, owner, priority, due date, RAG and the RAID entry type, and
 * optionally flags it as a risk for the weekly operational meeting.
 */
export async function createAction(formData: FormData): Promise<{ error?: string }> {
  const u = await requireUser()
  const title = String(formData.get("title") ?? "").trim()
  const functionArea = String(formData.get("functionArea") ?? "").trim()
  if (!title || !functionArea) {
    return { error: "Title and area are required." }
  }

  const description = joinDoneWhen(String(formData.get("description") ?? ""), String(formData.get("doneWhen") ?? ""))
  const siteId = Number(formData.get("siteId")) || null
  let ownerUserId = String(formData.get("ownerUserId") ?? "").trim() || null

  const priorityRaw = String(formData.get("priority") ?? "Medium").trim()
  const priority = ["High", "Medium", "Low"].includes(priorityRaw)
    ? priorityRaw
    : "Medium"

  const ragRaw = String(formData.get("rag") ?? "auto").trim()
  // "auto" (default) leaves RAG auto-calculated; a colour pins it manually.
  const ragOverride = ["red", "amber", "green"].includes(ragRaw) ? ragRaw : null

  const entryType = cleanEntryType(formData.get("entryType"))

  const dueRaw = String(formData.get("dueDate") ?? "").trim()
  const dueDate = /^\d{4}-\d{2}-\d{2}$/.test(dueRaw) ? dueRaw : null

  // A "Risk" entry type implies the risk flag for the weekly meeting register.
  const isRisk =
    entryType === "Risk" || String(formData.get("isRisk")) === "true"

  // Resolve the owner's display name so the free-text owner stays in sync.
  // When no owner is chosen, fall back to the keyword/area routing (e.g.
  // "apprentice" → Ravi, "lease" → Cosmin, else the area lead).
  let ownerName = "Unassigned"
  if (!ownerUserId) {
    const fallback = await resolveDefaultOwner(functionArea, title, description)
    if (fallback) {
      ownerUserId = fallback.id
      ownerName = fallback.name
    }
  } else {
    const [owner] = await db
      .select({ name: user.name })
      .from(user)
      .where(eq(user.id, ownerUserId))
    ownerName = owner?.name ?? "Unassigned"
  }

  const smart = checkSmart({ title, description, checklist: null, dueDate, ownerUserId })
  if (!smart.ok) return { error: smartError(smart) }

  await db.insert(actions).values({
    title,
    description,
    functionArea,
    entryType,
    siteId,
    owner: ownerName,
    ownerUserId,
    createdByUserId: u.id,
    priority,
    status: "Open",
    rag: ragOverride ?? "amber",
    ragOverride,
    dueDate,
    isRisk,
  })

  revalidatePath("/governance")
  revalidatePath("/", "layout")
  return {}
}

export async function setActionStatus(formData: FormData) {
  await requireUser()
  const id = Number(formData.get("id"))
  const status = String(formData.get("status"))
  if (!id || !ACTION_STATUSES.includes(status)) return
  await db.update(actions).set({ status, updatedAt: new Date() }).where(eq(actions.id, id))
  revalidatePath("/governance")
  // Every to-do view (My actions, header count) reads action status.
  revalidatePath("/", "layout")
}

const ACTION_STATUSES = ["Open", "In Progress", "Blocked", "Closed"]

/**
 * Accept an AI-proposed (status "Proposed") action into the live register.
 * Flips it to "Open" so it counts toward the area RAG, open totals and the
 * auto-escalation engine. Only acts on Proposed rows.
 */
export async function acceptProposedAction(formData: FormData) {
  const u = await requireUser()
  const id = Number(formData.get("id"))
  if (!id) return
  await db
    .update(actions)
    .set({ status: "Open", createdByUserId: u.id, updatedAt: new Date() })
    .where(and(eq(actions.id, id), eq(actions.status, "Proposed")))
  revalidatePath("/governance")
  revalidatePath("/")
}

/**
 * Dismiss an AI-proposed action. We delete the draft outright (it never became
 * a live register item), so dismissed suggestions don't clutter the log. Only
 * acts on Proposed rows.
 */
export async function dismissProposedAction(formData: FormData) {
  await requireUser()
  const id = Number(formData.get("id"))
  if (!id) return
  await db
    .delete(actions)
    .where(and(eq(actions.id, id), eq(actions.status, "Proposed")))
  revalidatePath("/governance")
  revalidatePath("/")
}

/**
 * Assign an action/risk to an owner (a dashboard user). Owners feed Cosmin's
 * weekly operational meeting register. Passing an empty value clears it.
 */
export async function assignActionOwner(formData: FormData) {
  await requireUser()
  const id = Number(formData.get("id"))
  if (!id) return
  const ownerUserId = String(formData.get("ownerUserId") ?? "").trim() || null

  let ownerName: string | null = null
  if (ownerUserId) {
    const [u] = await db
      .select({ name: user.name })
      .from(user)
      .where(eq(user.id, ownerUserId))
    ownerName = u?.name ?? null
  }

  await db
    .update(actions)
    .set({
      ownerUserId,
      // Keep the free-text owner in sync with the assigned person's name.
      ...(ownerName ? { owner: ownerName } : {}),
    })
    .where(eq(actions.id, id))
  revalidatePath("/governance")
  revalidatePath("/")
}

/** Flag/unflag an action as a risk for the weekly operational meeting. */
export async function setActionRisk(formData: FormData) {
  await requireUser()
  const id = Number(formData.get("id"))
  if (!id) return
  const isRisk = String(formData.get("isRisk")) === "true"
  await db.update(actions).set({ isRisk }).where(eq(actions.id, id))
  revalidatePath("/governance")
  revalidatePath("/")
}

/**
 * Amend an action's RAG status. Used in the action register and live during
 * the weekly operational meeting. Passing "auto" clears the manual pin and
 * returns the item to the auto-calculated RAG (age + priority + KPI + 5x5);
 * a colour value pins it manually. The change writes straight back to the
 * shared action register.
 */
export async function setActionRag(formData: FormData) {
  await requireUser()
  const id = Number(formData.get("id"))
  const rag = String(formData.get("rag"))
  if (!id) return
  if (rag === "auto") {
    await db.update(actions).set({ ragOverride: null }).where(eq(actions.id, id))
  } else if (["red", "amber", "green"].includes(rag)) {
    await db
      .update(actions)
      .set({ ragOverride: rag, rag })
      .where(eq(actions.id, id))
  } else {
    return
  }
  revalidatePath("/governance")
  revalidatePath("/")
}

/**
 * Edit an action's core fields — title, description and priority — inline from
 * the register. Priority feeds the auto-RAG escalation, so changing it can
 * change the computed colour. Owner, due date and RAG have their own actions.
 */
export async function editActionDetails(formData: FormData): Promise<{ error?: string }> {
  await requireUser()
  const id = Number(formData.get("id"))
  if (!id) return { error: "Missing action." }
  const [row] = await db
    .select({
      title: actions.title,
      description: actions.description,
      dueDate: actions.dueDate,
      ownerUserId: actions.ownerUserId,
      checklist: actions.checklist,
    })
    .from(actions)
    .where(eq(actions.id, id))
  if (!row) return { error: "Action not found." }
  const title = formData.has("title") ? String(formData.get("title") ?? "").trim() : row.title
  if (!title) return { error: "Title is required." }
  const rawDescription = formData.has("description") ? String(formData.get("description") ?? "") : row.description ?? ""
  const description = formData.has("doneWhen")
    ? joinDoneWhen(rawDescription, String(formData.get("doneWhen") ?? ""))
    : rawDescription.trim() || null
  const priorityRaw = String(formData.get("priority") ?? "Medium").trim()
  const priority = ["High", "Medium", "Low"].includes(priorityRaw)
    ? priorityRaw
    : "Medium"

  // Changing the wording must leave a SMART action. A priority-only change
  // does not touch the wording, so existing actions are never forced rewrites.
  const wordingChanged = title !== row.title || (description ?? "") !== (row.description ?? "").trim()
  if (wordingChanged) {
    const smart = checkSmart({
      title,
      description,
      checklist: row.checklist,
      dueDate: row.dueDate ? String(row.dueDate).slice(0, 10) : null,
      ownerUserId: row.ownerUserId,
    })
    if (!smart.ok) return { error: smartError(smart) }
  }

  await db
    .update(actions)
    .set({ title, description, priority, updatedAt: new Date() })
    .where(eq(actions.id, id))
  revalidatePath("/governance")
  revalidatePath("/", "layout")
  return {}
}

/**
 * Set (or clear) an action's due date from the register. Drives overdue
 * flagging and the daily red-action reminders. Empty value clears the date.
 */
export async function setActionDueDate(formData: FormData) {
  await requireUser()
  const id = Number(formData.get("id"))
  if (!id) return
  const raw = String(formData.get("dueDate") ?? "").trim()
  // Accept YYYY-MM-DD from the date input, or clear when empty.
  const dueDate = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : null
  await db.update(actions).set({ dueDate }).where(eq(actions.id, id))
  revalidatePath("/governance")
  revalidatePath("/")
}

export type ConfirmSiteWeekResult = { ok: true } | { ok: false; error: string }

/**
 * Standard weekly site confirmation. Rule refusals (missing subletting value,
 * unticked attestation, a week the COO confirmed with exceptions, write locks)
 * are RETURNED so the dialog can show them inline. They must never be thrown:
 * production masks a thrown message behind a generic "server error" page and
 * the user loses the form.
 */
export async function confirmSiteWeek(formData: FormData): Promise<ConfirmSiteWeekResult> {
  const siteId = Number(formData.get("siteId"))
  // Scoped to this one site: dashboard users pass for any site; a non-dashboard
  // manager may only confirm the site they run.
  const user = await requireSiteAccess(siteId)
  const weekEnding = String(formData.get("weekEnding"))
  const attestation = checkAttestation(formData.get("attested"), formData.get("attestationVersion"))
  if (!attestation.ok) return { ok: false, error: attestation.error }
  const writeBlock = await confirmationWriteBlock()
  if (writeBlock) return { ok: false, error: writeBlock }
  const [siteRow] = await db.select({ name: sites.name }).from(sites).where(eq(sites.id, siteId))
  const [subRow] = await db
    .select({ amount: sublettingTakings.amount })
    .from(sublettingTakings)
    .where(and(eq(sublettingTakings.siteId, siteId), eq(sublettingTakings.weekEnding, weekEnding)))
  const subCheck = checkSiteConfirmSubletting(siteRow?.name, sublettingEntryFor(subRow ?? null))
  if (!subCheck.ok) return { ok: false, error: subCheck.error }
  // A week the COO confirmed with exceptions stays flagged until this site's own
  // manager confirms it; anyone else's standard confirmation is refused.
  const activeOverride = await loadActiveOverride(siteId, weekEnding)
  const overrideDecision = decideStandardConfirm({
    activeOverride,
    confirmerIsSiteManager:
      (await siteManagerUserIds(siteId)).includes(user.id) || (await getManagedSiteIds(user)).includes(siteId),
  })
  if (!overrideDecision.ok) return { ok: false, error: overrideDecision.error }
  const siteNameConfirmed = String(formData.get("siteNameConfirmed") ?? "").trim()
  const locationConfirmed = String(formData.get("locationConfirmed") ?? "").trim()
  const brandConfirmed = String(formData.get("brandConfirmed") ?? "").trim()
  const managerConfirmed = String(formData.get("managerConfirmed") ?? "").trim()
  const headcountRaw = formData.get("headcountConfirmed")
  const headcountConfirmed =
    headcountRaw && String(headcountRaw).trim() ? Number(headcountRaw) : null
  const notes = String(formData.get("notes") ?? "").trim() || null
  // Per-barber, per-flag accept/refuse decisions the manager made while
  // reviewing the computed RTB (posted as a JSON string hidden field).
  let discrepancyState: unknown = null
  const rawDiscrepancy = formData.get("discrepancyState")
  if (rawDiscrepancy && String(rawDiscrepancy).trim()) {
    try {
      discrepancyState = JSON.parse(String(rawDiscrepancy))
    } catch {
      discrepancyState = null
    }
  }
  // Manager's paid/not-paid call on each barber's unconfirmed no-shows for the
  // week: { [barberId]: "paid" | "not_paid" }.
  let noShowDecisions: Record<string, "paid" | "not_paid"> = {}
  const rawNoShow = formData.get("noShowDecisions")
  if (rawNoShow && String(rawNoShow).trim()) {
    try {
      noShowDecisions = JSON.parse(String(rawNoShow)) as Record<
        string,
        "paid" | "not_paid"
      >
    } catch {
      noShowDecisions = {}
    }
  }
  if (!siteId || !weekEnding) return { ok: false, error: "Missing site or week." }

  const existing = await db
    .select()
    .from(siteConfirmations)
    .where(
      and(
        eq(siteConfirmations.siteId, siteId),
        eq(siteConfirmations.weekEnding, weekEnding),
      ),
    )

  const values = {
    confirmed: true,
    confirmedBy: user.name || user.email,
    confirmedRole: (user as { role?: string }).role ?? "Functional Leader",
    siteNameConfirmed: siteNameConfirmed || null,
    locationConfirmed: locationConfirmed || null,
    brandConfirmed: brandConfirmed || null,
    managerConfirmed: managerConfirmed || null,
  headcountConfirmed,
  notes,
  discrepancyState: discrepancyState ?? null,
  confirmedAt: new Date(),
  }

  if (existing.length > 0) {
    await db
      .update(siteConfirmations)
      .set(values)
      .where(eq(siteConfirmations.id, existing[0].id))
  } else {
    await db.insert(siteConfirmations).values({ siteId, weekEnding, ...values })
  }

  // Covered values = what the manager attested (headcount, subletting, site takings
  // total). Any later change to them invalidates this and reopens the confirmation.
  void subRow
  await recordAttestationAudited(
    buildAttestation({
      scope: "site-confirmation",
      recordKey: siteWeekKey(siteId, weekEnding),
      period: weekEnding,
      attestedByUserId: user.id,
      attestedByName: user.name || user.email,
      attestedAt: new Date().toISOString(),
      values: await currentSiteWeekValues(siteId, weekEnding),
    }),
    { id: user.id, name: user.name || user.email },
    null,
  )

  // The manager's own confirmation clears the flag. The override and its
  // exceptions stay in the append-only tables and the audit log.
  if (overrideDecision.clearsOverride && activeOverride) {
    await insertClearance({
      overrideId: activeOverride.id,
      siteId,
      weekEnding,
      clearedBy: { id: user.id, name: user.name || user.email },
    })
    const cleared = clearanceAuditRecord({
      overrideId: activeOverride.id,
      siteId,
      siteName: normalizeSiteName(siteRow?.name ?? ""),
      weekEnding,
      clearedByName: user.name || user.email,
      clearedAt: new Date().toISOString(),
    })
    await audit({
      barberId: null,
      entity: cleared.entity,
      entityId: cleared.entityId,
      action: cleared.action,
      summary: cleared.summary,
      detail: cleared.detail,
      actor: { id: user.id, name: user.name || user.email },
    })
  }

  // Persist the confirmed manager/headcount/name back onto the site record so
  // the Sites list and detail page always reflect the latest confirmation
  // (important for sites like F.AF where no barbers enter takings).
  const siteUpdate: Record<string, unknown> = {}
  if (siteNameConfirmed) siteUpdate.name = siteNameConfirmed
  if (locationConfirmed) siteUpdate.location = locationConfirmed
  if (brandConfirmed) siteUpdate.brand = brandConfirmed
  if (managerConfirmed) siteUpdate.managerName = managerConfirmed
  if (headcountConfirmed !== null) siteUpdate.headcount = headcountConfirmed
  if (Object.keys(siteUpdate).length > 0) {
    await db.update(sites).set(siteUpdate).where(eq(sites.id, siteId))
  }

  // Apply the manager's paid/not-paid call on each barber's no-shows for the
  // week. Paid → the no-show fees become card revenue with normal split/RTB;
  // not-paid → they stay logged at £0. Done BEFORE the capacity/RTB sync so the
  // weekly rollup reflects any newly-confirmed revenue.
  for (const [barberIdStr, decision] of Object.entries(noShowDecisions)) {
    const barberId = Number(barberIdStr)
    if (!Number.isFinite(barberId)) continue
    await setBarberNoShowsPaid({
      barberId,
      weekEnding,
      paid: decision === "paid",
    })
  }

  // On weekly confirmation, sync the capacity (chair utilisation) and
  // Revenue-To-Business (£/barber) red actions for this site.
  await syncCapacityActions(siteId, weekEnding, user.name || user.email)

  revalidatePath("/sites")
  revalidatePath(`/sites/${siteId}`)
  revalidatePath("/")

  // Event-driven cadence: the moment this confirmation completes the weekly
  // collection (every site + submission in), advance the cadence NOW so the COO
  // narrative request is generated immediately — no waiting for the next cron
  // tick. Best-effort and gated on completeness so it never fires premature
  // chase emails from a single confirmation.
  const triggerStartedAt = new Date()
  const trigger = await advanceCadenceIfComplete(weekEnding)
  const emails = trigger ? await emailsSentSince(triggerStartedAt, weekEnding).catch(() => []) : []
  await recordConfirmationAudit({
    kind: "site-week",
    entityId: `${siteId}:${weekEnding}`,
    weekEnding,
    confirmer: { id: user.id, name: user.name || user.email, email: user.email },
    confirmedAt: triggerStartedAt,
    trigger,
    emails,
  })
  return { ok: true }
}

/** Recompute chair-utilisation and RTB red actions for a site + week. */
async function syncCapacityActions(
  siteId: number,
  weekEnding: string,
  owner: string,
) {
  const [site] = await db.select().from(sites).where(eq(sites.id, siteId))
  if (!site) return
  const siteName = normalizeSiteName(site.name)

  const [barberAgg] = await db
    .select({ c: sql<number>`count(*)` })
    .from(barbers)
    .where(and(eq(barbers.siteId, siteId), eq(barbers.active, true)))
  const activeBarbers = Number(barberAgg?.c ?? 0)

  // Chair utilisation — barbershops only.
  if ((site.siteType ?? "barbershop") === "barbershop") {
    const capacity = site.chairCapacity ?? 0
    const vacant = Math.max(0, capacity - activeBarbers)
    await syncKpiAction({
      open: capacity > 0 && activeBarbers < capacity,
      title: `Chair capacity underutilised — ${siteName}`,
      functionArea: "Capacity",
      siteId,
      owner,
      description: `${siteName} is running ${activeBarbers} of ${capacity} chairs (${vacant} vacant). Underutilised — recruit or reallocate to fill capacity.`,
    })

    // Revenue To Business — expected = barbers x £/barber, vs rent returned.
    const [rentAgg] = await db
      .select({
        rent: sql<number>`coalesce(sum(${weeklyTakings.cashRent} + ${weeklyTakings.cardRent}), 0)`,
      })
      .from(weeklyTakings)
      .where(
        and(
          eq(weeklyTakings.siteId, siteId),
          eq(weeklyTakings.weekEnding, weekEnding),
        ),
      )
    const rtbActual = Number(rentAgg?.rent ?? 0)
    const { rtbHeadcount, perBarber, expected } = await getSiteRtbTarget(siteId, weekEnding)
    await syncKpiAction({
      open: expected > 0 && rtbActual < expected,
      title: `Revenue-To-Business below target — ${siteName}`,
      functionArea: "RTB",
      siteId,
      owner,
      description: `RTB for W/E ${fmtWeekLong(weekEnding)} was ${fmtGBP(
        rtbActual,
      )} against an expected ${fmtGBP(expected)} (${rtbHeadcount} barbers x ${fmtGBP(
        perBarber,
      )}). Below the £${perBarber}/barber assumption.`,
    })
  }
}

/** Record a site's weekly subletting (chair/room rent) income.
 *  Below the weekly target is RED and raises a quarterly review action. */
export async function saveSubletting(formData: FormData) {
  const siteId = Number(formData.get("siteId"))
  // Scoped to this one site (F.AF manager can record their own subletting).
  const user = await requireSiteAccess(siteId)
  const weekEnding = String(formData.get("weekEnding"))
  const parsedAmount = parseSublettingInput(formData.get("amount"))
  if (!parsedAmount.ok) throw new Error(parsedAmount.error)
  const amount = parsedAmount.amount
  const targetRaw = formData.get("target")
  const target =
    targetRaw && String(targetRaw).trim()
      ? Number(targetRaw)
      : SUBLET_WEEKLY_TARGET
  const notes = String(formData.get("notes") ?? "").trim() || null
  if (!siteId || !weekEnding) throw new Error("Missing site or week")

  const recordedBy = user.name || user.email

  const existing = await db
    .select({ id: sublettingTakings.id })
    .from(sublettingTakings)
    .where(
      and(
        eq(sublettingTakings.siteId, siteId),
        eq(sublettingTakings.weekEnding, weekEnding),
      ),
    )

  const values = {
    amount: String(amount),
    target: String(target),
    recordedBy,
    notes,
  }

  if (existing.length > 0) {
    await db
      .update(sublettingTakings)
      .set(values)
      .where(eq(sublettingTakings.id, existing[0].id))
  } else {
    await db
      .insert(sublettingTakings)
      .values({ siteId, weekEnding, ...values })
  }
  await reattestSiteWeek(siteId, weekEnding, { id: user.id, name: user.name || user.email })

  // Below target → ensure an open quarterly review action exists for this site.
  const [site] = await db.select().from(sites).where(eq(sites.id, siteId))
  const siteName = normalizeSiteName(site?.name) ?? "Site"
  await syncKpiAction({
    open: amount < target,
    title: `Subletting below target — ${siteName}`,
    functionArea: "Subletting",
    siteId,
    owner: recordedBy,
    description: `Weekly subletting income was below the £${SUBLET_WEEKLY_TARGET} target (W/E ${fmtWeekLong(
      weekEnding,
    )}). Review quarterly and agree corrective action with the site manager.`,
  })

  revalidatePath("/sites")
  revalidatePath(`/sites/${siteId}`)
  revalidatePath("/")
}

/** Record a training academy's weekly throughput (private learners + apprentices).
 *  Below either weekly capacity is RED and raises a review action. */
export async function saveTrainingWeek(formData: FormData) {
  // Rendered on the weekly data-entry page, so allow any data-entry user
  // (barbers + management) to record academy throughput.
  const user = await requireDataEntry()
  const siteId = Number(formData.get("siteId"))
  const weekEnding = String(formData.get("weekEnding"))
  const privateLearners = Number(formData.get("privateLearners") ?? 0) || 0
  const apprentices = Number(formData.get("apprentices") ?? 0) || 0
  const notes = String(formData.get("notes") ?? "").trim() || null
  if (!siteId || !weekEnding) throw new Error("Missing site or week")

  const recordedBy = user.name || user.email
  const [site] = await db.select().from(sites).where(eq(sites.id, siteId))
  if (!site) throw new Error("Site not found")

  const existing = await db
    .select({ id: trainingWeeks.id })
    .from(trainingWeeks)
    .where(
      and(
        eq(trainingWeeks.siteId, siteId),
        eq(trainingWeeks.weekEnding, weekEnding),
      ),
    )

  const values = { privateLearners, apprentices, recordedBy, notes }
  if (existing.length > 0) {
    await db
      .update(trainingWeeks)
      .set(values)
      .where(eq(trainingWeeks.id, existing[0].id))
  } else {
    await db.insert(trainingWeeks).values({ siteId, weekEnding, ...values })
  }

  const learnerCap = site.learnerCapacity ?? 0
  const apprenticeCap = site.apprenticeCapacity ?? 0
  const below =
    (learnerCap > 0 && privateLearners < learnerCap) ||
    (apprenticeCap > 0 && apprentices < apprenticeCap)

  await syncKpiAction({
    open: below,
    title: `Training below capacity — ${normalizeSiteName(site.name)}`,
    functionArea: "Training",
    siteId,
    owner: recordedBy,
    description: `Weekly training throughput was below target (W/E ${fmtWeekLong(
      weekEnding,
    )}): ${privateLearners}/${learnerCap} private learners, ${apprentices}/${apprenticeCap} apprentices. Underutilised — agree a plan to fill capacity.`,
  })

  revalidatePath("/sites")
  revalidatePath(`/sites/${siteId}`)
  revalidatePath("/")
}
