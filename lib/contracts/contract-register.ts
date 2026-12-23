import "server-only"
import { sql } from "drizzle-orm"
import { db } from "@/lib/db"
import { audit } from "@/lib/hr-audit"
import { londonToday } from "@/lib/pay-rates"
import { loadEmploymentStatuses } from "@/lib/people/employment-type"
import type { EmploymentType } from "@/lib/people/types"
import {
  CONTRACT_ACTION_CHECKLIST,
  CONTRACT_ACTION_SOURCE,
  CONTRACT_FIELDS,
  FIELD_LABEL,
  addDaysIso,
  breachActionRef,
  breachActionTitle,
  changedContractFields,
  contractActionDescription,
  contractActionRef,
  contractActionTitle,
  fmtPence,
  mergeContractUpdate,
  planContractActions,
  validateContractInput,
  type ContractInput,
  type ContractRecord,
  type ContractSourceKind,
  type EvidenceWeek,
  type SweepPerson,
} from "./contract-register-shared"
import {
  TAKINGS_GAP_DUE_DAYS,
  TAKINGS_GAP_SOURCE,
  arrangementEvidence,
  gapOwner,
  planGapActions,
  takingsGapActionRef,
  takingsGapActionTitle,
  takingsGapDescription,
  type ArrangementResult,
  type PeriodRow,
} from "./arrangement-shared"
import { ascertainFor } from "./arrangements"

type Row = Record<string, unknown>
const rowsOf = (res: unknown) => ((res as { rows?: Row[] }).rows ?? (res as Row[])) as Row[]

/** HR owners for contract actions (Luke Dilly + Cosmin). Escalation: Cosmin only. */
const LUKE_USER_ID = "o1HqPKyjEO0BV2ZuUPk3CT732wo165JN"
const COSMIN_USER_ID = "BxyGXuzBEpMiUXgT8TvB6lnoF7HWpIaB"
const SYSTEM_ACTOR = { id: null, name: "System (contract register)" }

export async function contractSchemaReady(): Promise<boolean> {
  const r = rowsOf(
    await db.execute(sql`
      select count(*)::int as n from information_schema.tables
      where table_name in ('person_contracts', 'contract_breach_flags')`),
  )
  return Number(r[0]?.n ?? 0) === 2
}

/** Writes are refused on preview deployments (they share the production database). */
export function contractWriteBlock(): string | null {
  return process.env.VERCEL_ENV === "preview" ? "Preview deployments can't change the contract register." : null
}

const num = (v: unknown) => (v == null ? null : Number(v))
const str = (v: unknown) => (v == null ? null : String(v))
const day = (v: unknown) => (v == null ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10))

function toRecord(r: Row): ContractRecord {
  return {
    id: Number(r.id),
    barberId: Number(r.barber_id),
    status: r.status as ContractRecord["status"],
    contractType: str(r.contract_type),
    contractDate: day(r.contract_date),
    driveUrl: str(r.drive_url),
    splitPercent: num(r.split_percent),
    fixedAmountPence: num(r.fixed_amount_pence),
    paymentFrequency: (r.payment_frequency as ContractRecord["paymentFrequency"]) ?? null,
    paymentDueDays: num(r.payment_due_days),
    graceDays: num(r.grace_days),
    noticePeriodDays: num(r.notice_period_days),
    lateInterestTerms: str(r.late_interest_terms),
    note: str(r.note),
    source: String(r.source),
    sourceKind: r.source_kind as ContractSourceKind,
    recordedByName: String(r.recorded_by_name),
    recordedAt: r.recorded_at instanceof Date ? r.recorded_at.toISOString() : String(r.recorded_at),
    supersedesId: num(r.supersedes_id),
  }
}

export async function loadContractHistory(barberId: number): Promise<ContractRecord[]> {
  const rows = rowsOf(await db.execute(sql`select * from person_contracts where barber_id = ${barberId} order by id desc`))
  return rows.map(toRecord)
}

export async function loadCurrentContracts(): Promise<Map<number, ContractRecord>> {
  const rows = rowsOf(
    await db.execute(sql`select distinct on (barber_id) * from person_contracts order by barber_id, id desc`),
  )
  return new Map(rows.map((r) => [Number(r.barber_id), toRecord(r)]))
}

export type BreachFlag = {
  id: number
  barberId: number
  flagKey: string
  firstWeek: string
  lastWeek: string
  weeks: number
  totalShortfallPence: number
  /** Older flags carry `weeks`; arrangement-based flags carry `rows` + basis. */
  evidence: { reason: string; weeks?: EvidenceWeek[]; rows?: PeriodRow[]; basis?: "fixed" | "percentage"; frequency?: string }
  actionId: number | null
  raisedAt: string
  status: "open" | "dismissed"
  statusNote: string | null
  statusByName: string | null
}

function toFlag(r: Row): BreachFlag {
  return {
    id: Number(r.id),
    barberId: Number(r.barber_id),
    flagKey: String(r.flag_key),
    firstWeek: day(r.first_week) ?? "",
    lastWeek: day(r.last_week) ?? "",
    weeks: Number(r.weeks),
    totalShortfallPence: Number(r.total_shortfall_pence),
    evidence: r.evidence as BreachFlag["evidence"],
    actionId: num(r.action_id),
    raisedAt: r.raised_at instanceof Date ? r.raised_at.toISOString() : String(r.raised_at),
    status: r.status as BreachFlag["status"],
    statusNote: str(r.status_note),
    statusByName: str(r.status_by_name),
  }
}

export async function loadBreachFlags(barberId?: number): Promise<BreachFlag[]> {
  const rows = rowsOf(
    await db.execute(
      barberId == null
        ? sql`select * from contract_breach_flags order by id desc`
        : sql`select * from contract_breach_flags where barber_id = ${barberId} order by id desc`,
    ),
  )
  return rows.map(toFlag)
}

export async function loadOpenContractActions(barberId: number): Promise<{ id: number; title: string; dueDate: string | null }[]> {
  const rows = rowsOf(
    await db.execute(sql`
      select id, title, due_date from actions
      where status <> 'Closed'
        and (external_reference = ${contractActionRef(barberId)} or external_reference like ${`potential-breach:${barberId}:%`})
      order by id`),
  )
  return rows.map((r) => ({ id: Number(r.id), title: String(r.title), dueDate: day(r.due_date) }))
}

export type RecordContractResult = { ok: true; changed: (keyof ContractInput)[]; id: number | null; sweep?: SweepResult } | { ok: false; error: string }

/**
 * Record a register entry (append-only). `raw` may be partial: missing fields
 * keep their current value. Unchanged entries write nothing. Audited.
 */
export async function recordContract(
  barberId: number,
  raw: Record<string, unknown>,
  meta: { source: string; sourceKind: ContractSourceKind; actor: { id: string | null; name: string } },
  opts: { sweep?: boolean } = {},
): Promise<RecordContractResult> {
  const block = contractWriteBlock()
  if (block) return { ok: false, error: block }
  if (!(await contractSchemaReady())) return { ok: false, error: "The contract register isn't switched on yet." }
  const b = rowsOf(await db.execute(sql`select id, name from barbers where id = ${barberId}`))[0]
  if (!b) return { ok: false, error: `No person with id ${barberId}.` }

  const history = await loadContractHistory(barberId)
  const current = history[0] ?? null
  const parsed = validateContractInput(mergeContractUpdate(current, raw), londonToday())
  if (!parsed.ok) return parsed
  const v = parsed.value
  const changed = changedContractFields(current, v)
  if (current && changed.length === 0) return { ok: true, changed: [], id: null }

  const ins = rowsOf(
    await db.execute(sql`
      insert into person_contracts (
        barber_id, status, contract_type, contract_date, drive_url, split_percent, fixed_amount_pence,
        payment_frequency, payment_due_days, grace_days, notice_period_days, late_interest_terms, note,
        source, source_kind, recorded_by_user_id, recorded_by_name, supersedes_id
      ) values (
        ${barberId}, ${v.status}, ${v.contractType}, ${v.contractDate}, ${v.driveUrl}, ${v.splitPercent}, ${v.fixedAmountPence},
        ${v.paymentFrequency}, ${v.paymentDueDays}, ${v.graceDays}, ${v.noticePeriodDays}, ${v.lateInterestTerms}, ${v.note},
        ${meta.source}, ${meta.sourceKind}, ${meta.actor.id}, ${meta.actor.name}, ${current?.id ?? null}
      ) returning id`),
  )
  const id = Number(ins[0].id)
  await audit({
    barberId,
    entity: "contract",
    entityId: id,
    action: current ? "updated" : "recorded",
    summary: `Contract register ${current ? "updated" : "recorded"} for ${b.name}: ${v.status === "missing" ? "Missing" : "On file"}${v.contractType ? ` (${v.contractType})` : ""}. Changed: ${changed.map((k) => FIELD_LABEL[k]).join(", ")}.`,
    detail: {
      source: meta.source,
      sourceKind: meta.sourceKind,
      supersedesId: current?.id ?? null,
      changed: Object.fromEntries(changed.map((k) => [k, { from: current ? current[k] : null, to: v[k] }])),
    },
    actor: meta.actor,
  })
  const sweep = opts.sweep === false ? undefined : await runContractSweep({ apply: true })
  return { ok: true, changed, id, sweep }
}

export async function dismissBreachFlag(flagId: number, note: string, actor: { id: string | null; name: string }) {
  const block = contractWriteBlock()
  if (block) return { ok: false as const, error: block }
  const n = note.trim()
  if (n.length < 5 || n.length > 500) return { ok: false as const, error: "Say why this is not a breach (5–500 characters)." }
  const r = rowsOf(
    await db.execute(sql`
      update contract_breach_flags set status = 'dismissed', status_note = ${n}, status_by_name = ${actor.name}, status_at = now()
      where id = ${flagId} and status = 'open' returning barber_id, action_id`),
  )[0]
  if (!r) return { ok: false as const, error: "That flag is no longer open." }
  if (r.action_id != null)
    await db.execute(sql`update actions set status = 'Closed', updated_at = now() where id = ${Number(r.action_id)} and status <> 'Closed'`)
  await audit({
    barberId: Number(r.barber_id),
    entity: "contract-breach-flag",
    entityId: flagId,
    action: "dismissed",
    summary: `Potential contract breach flag #${flagId} dismissed as not a breach: ${n}`,
    detail: { actionId: r.action_id ?? null },
    actor,
  })
  return { ok: true as const, barberId: Number(r.barber_id) }
}

// ---------------------------------------------------------------------------
// Weekly sweep: missing-contract actions + breach ascertainment. Sends no email.

export type SweepResult = {
  mode: "apply" | "dry-run"
  blocked: string | null
  todayIso: string
  people: number
  created: { actionId: number | null; barberId: number; name: string; reraised: boolean }[]
  closed: { actionId: number; barberId: number; name: string }[]
  breach: {
    barberId: number
    name: string
    result: ArrangementResult["kind"]
    basis?: "fixed" | "percentage"
    gapWeeks?: number
    flagged?: { flagId: number | null; actionId: number | null; totalPence: number; weeks: number }
    reason?: string
  }[]
  gapActions: { kind: "create" | "update" | "close"; actionId: number | null; barberId: number; weeks: number; owner: string | null }[]
}

async function loadSweepPeople(today: string): Promise<SweepPerson[]> {
  const barbers = rowsOf(await db.execute(sql`select id, name, active from barbers order by id`))
  const statuses = await loadEmploymentStatuses(today)
  const contracts = await loadCurrentContracts()
  return barbers.map((b) => {
    const id = Number(b.id)
    const kind = statuses.get(id)?.kind
    return {
      barberId: id,
      name: String(b.name),
      active: !!b.active,
      employmentType: kind && kind !== "unevidenced" ? (kind as EmploymentType) : null,
      contract: contracts.get(id) ?? null,
    }
  })
}

export async function runContractSweep({ apply }: { apply: boolean }): Promise<SweepResult> {
  const today = londonToday()
  const blocked = !(await contractSchemaReady()) ? "Contract register migration not applied." : contractWriteBlock()
  const result: SweepResult = { mode: apply && !blocked ? "apply" : "dry-run", blocked, todayIso: today, people: 0, created: [], closed: [], breach: [], gapActions: [] }
  if (!(await contractSchemaReady())) return result
  const write = result.mode === "apply"

  const people = await loadSweepPeople(today)
  result.people = people.length
  const actionRows = rowsOf(
    await db.execute(sql`select id, external_reference, status from actions where external_reference like 'contract-missing:%'`),
  )
  const actions = actionRows.map((a) => ({
    id: Number(a.id),
    barberId: Number(String(a.external_reference).split(":")[1]),
    open: a.status !== "Closed",
  }))

  for (const op of planContractActions(people, actions, today)) {
    if (op.kind === "create") {
      let actionId: number | null = null
      if (write) {
        const ins = rowsOf(
          await db.execute(sql`
            insert into actions (title, description, function_area, owner, owner_user_id, co_owner_user_ids, priority, status, rag,
              due_date, entry_type, external_reference, checklist, source_note)
            values (${contractActionTitle(op.name)}, ${contractActionDescription(op.name, op.reraised)}, 'HR', 'Luke Dilly', ${LUKE_USER_ID},
              ${sql`array[${COSMIN_USER_ID}]::text[]`}, 'High', 'Open', 'amber', ${op.dueDate}, 'Action', ${contractActionRef(op.barberId)},
              ${JSON.stringify(CONTRACT_ACTION_CHECKLIST.map((label) => ({ label, done: false })))}::jsonb, ${CONTRACT_ACTION_SOURCE})
            returning id`),
        )
        actionId = Number(ins[0].id)
        await audit({
          barberId: op.barberId,
          entity: "action",
          entityId: actionId,
          action: op.reraised ? "contract-action-reraised" : "contract-action-raised",
          summary: `${op.reraised ? "Re-raised" : "Raised"} HR action #${actionId} "${contractActionTitle(op.name)}" (owners Luke + Cosmin, due ${op.dueDate}).`,
          detail: { ref: contractActionRef(op.barberId), dueDate: op.dueDate },
          actor: SYSTEM_ACTOR,
        })
      }
      result.created.push({ actionId, barberId: op.barberId, name: op.name, reraised: op.reraised })
    } else {
      if (write) {
        await db.execute(sql`update actions set status = 'Closed', updated_at = now() where id = ${op.actionId} and status <> 'Closed'`)
        await audit({
          barberId: op.barberId,
          entity: "action",
          entityId: op.actionId,
          action: "contract-action-closed",
          summary: `Closed HR action #${op.actionId}: ${op.name}'s contract is now On file with a Drive link.`,
          actor: SYSTEM_ACTOR,
        })
      }
      result.closed.push({ actionId: op.actionId, barberId: op.barberId, name: op.name })
    }
  }

  // Breach ascertainment by arrangement basis — only for people with recorded terms.
  const existing = new Set((await loadBreachFlags()).map((f) => f.flagKey))
  const leaving = new Map(
    rowsOf(await db.execute(sql`select id, leaving_date::text as ld from barbers`)).map((r) => [Number(r.id), (r.ld as string | null) ?? null]),
  )
  const gapPeople: { barberId: number; name: string; gaps: PeriodRow[] }[] = []
  for (const p of people) {
    const c = p.contract as ContractRecord | null
    if (!c || c.status !== "on-file" || (c.splitPercent == null && c.fixedAmountPence == null)) continue
    const a = await ascertainFor(p.barberId, c, leaving.get(p.barberId) ?? null)
    if (a.kind !== "not-assessed" && a.basis === "percentage") gapPeople.push({ barberId: p.barberId, name: p.name, gaps: a.gaps })
    if (a.kind !== "potential") {
      result.breach.push({
        barberId: p.barberId,
        name: p.name,
        result: a.kind,
        basis: a.kind === "not-assessed" ? undefined : a.basis,
        gapWeeks: a.kind === "not-assessed" ? undefined : a.gaps.length,
        reason: a.reason,
      })
      continue
    }
    if (existing.has(a.flagKey!)) {
      result.breach.push({ barberId: p.barberId, name: p.name, result: a.kind, reason: "Already flagged." })
      continue
    }
    let flagId: number | null = null
    let actionId: number | null = null
    if (write) {
      const act = rowsOf(
        await db.execute(sql`
          insert into actions (title, description, function_area, owner, owner_user_id, co_owner_user_ids, priority, status, rag,
            due_date, entry_type, external_reference, checklist, source_note)
          values (${breachActionTitle(p.name)}, ${arrangementEvidence(p.name, c, a)}, 'HR', 'Luke Dilly', ${LUKE_USER_ID},
            ${sql`array[${COSMIN_USER_ID}]::text[]`}, 'High', 'Open', 'amber', ${addDaysIso(today, 7)}, 'Action', ${breachActionRef(a.flagKey!)},
            ${JSON.stringify(
              [
                a.basis === "fixed" ? "Evidence checked against the payments recorded" : "Evidence checked against confirmed takings, RTB and payments recorded",
                "Spoken to the person",
                "Decision: dismiss the flag, or start the two-step breach confirmation on the People record",
              ].map((label) => ({ label, done: false })),
            )}::jsonb, 'Automatic: weekly contract sweep (potential breach, not confirmed)')
          returning id`),
      )
      actionId = Number(act[0].id)
      const fl = rowsOf(
        await db.execute(sql`
          insert into contract_breach_flags (barber_id, flag_key, contract_id, first_week, last_week, weeks, total_shortfall_pence, evidence, action_id)
          values (${p.barberId}, ${a.flagKey}, ${c.id}, ${a.firstPeriod}, ${a.lastPeriod}, ${a.outstandingPeriods}, ${a.totalShortfallPence},
            ${JSON.stringify({ reason: a.reason, basis: a.basis, frequency: a.frequency, rows: a.rows })}::jsonb, ${actionId})
          on conflict (flag_key) do nothing returning id`),
      )
      flagId = fl[0] ? Number(fl[0].id) : null
      await audit({
        barberId: p.barberId,
        entity: "contract-breach-flag",
        entityId: flagId,
        action: "potential-raised",
        summary: `POTENTIAL contract breach flagged for ${p.name} (not confirmed, ${a.basis} basis): ${a.outstandingPeriods} period(s), ${fmtPence(a.totalShortfallPence)} outstanding. HR action #${actionId}.`,
        detail: { flagKey: a.flagKey, actionId, reason: a.reason, basis: a.basis },
        actor: SYSTEM_ACTOR,
      })
    }
    result.breach.push({
      barberId: p.barberId,
      name: p.name,
      result: a.kind,
      basis: a.basis,
      gapWeeks: a.gaps.length,
      flagged: { flagId, actionId, totalPence: a.totalShortfallPence, weeks: a.outstandingPeriods },
    })
  }

  // Data-completion actions for percentage arrangements with missing/unconfirmed takings.
  await syncTakingsGapActions(gapPeople, write, today, result)
  return result
}

async function syncTakingsGapActions(
  gapPeople: { barberId: number; name: string; gaps: PeriodRow[] }[],
  write: boolean,
  today: string,
  result: SweepResult,
) {
  const label = (g: PeriodRow) => `W/E ${g.periodEnd}: ${g.gapReason}`
  const openRows = rowsOf(
    await db.execute(sql`
      select id, external_reference, checklist from actions
      where external_reference like 'contract-takings-gap:%' and status <> 'Closed'`),
  )
  const open = openRows.map((a) => ({
    id: Number(a.id),
    barberId: Number(String(a.external_reference).split(":")[1]),
    weeks: ((a.checklist as { label: string }[] | null) ?? []).map((x) => x.label),
  }))
  const ids = gapPeople.map((p) => p.barberId)
  const info = new Map<number, Record<string, unknown>>()
  if (ids.length) {
    for (const r of rowsOf(
      await db.execute(sql`
        select b.id, b.name, b.user_id, b.site_id, u.name as uname, (u.id is not null and u.suspended_at is null) as login_ok,
          coalesce(s.manager_user_ids, '{}') as mgr_ids
        from barbers b left join "user" u on u.id = b.user_id left join sites s on s.id = b.site_id
        where b.id = any(${sql`array[${sql.join(ids.map((i) => sql`${i}`), sql`, `)}]::int[]`})`),
    ))
      info.set(Number(r.id), r)
  }
  const userNames = new Map(rowsOf(await db.execute(sql`select id, name from "user"`)).map((u) => [String(u.id), String(u.name)]))
  const people = gapPeople.map((p) => {
    const r = info.get(p.barberId)
    const mgrIds = ((r?.mgr_ids as string[] | null) ?? []).filter((id) => userNames.has(id))
    const owner = gapOwner({
      individual: { userId: (r?.user_id as string | null) ?? null, name: p.name, active: !!r?.login_ok },
      siteManagers: mgrIds.map((id) => ({ userId: id, name: userNames.get(id)! })),
      hr: { userId: LUKE_USER_ID, name: "Luke Dilly" },
    })
    return { ...p, owner, labels: p.gaps.map(label) }
  })
  const ops = planGapActions(
    people.map((p) => ({ barberId: p.barberId, gaps: p.labels, owner: p.owner })),
    open,
  )
  for (const op of ops) {
    const p = people.find((x) => x.barberId === op.barberId)
    let actionId: number | null = op.kind === "create" ? null : op.actionId
    if (write) {
      if (op.kind === "create" && p) {
        const ins = rowsOf(
          await db.execute(sql`
            insert into actions (title, description, function_area, owner, owner_user_id, priority, status, rag,
              due_date, entry_type, external_reference, checklist, source_note)
            values (${takingsGapActionTitle(p.name)}, ${takingsGapDescription(p.name, p.gaps, op.owner)}, 'RTB', ${op.owner.name}, ${op.owner.userId},
              'High', 'Open', 'amber', ${addDaysIso(today, TAKINGS_GAP_DUE_DAYS)}, 'Action', ${takingsGapActionRef(p.barberId)},
              ${JSON.stringify(p.labels.map((l) => ({ label: l, done: false })))}::jsonb, ${TAKINGS_GAP_SOURCE})
            returning id`),
        )
        actionId = Number(ins[0].id)
      } else if (op.kind === "update" && p) {
        await db.execute(sql`
          update actions set description = ${takingsGapDescription(p.name, p.gaps, p.owner)},
            checklist = ${JSON.stringify(p.labels.map((l) => ({ label: l, done: false })))}::jsonb, updated_at = now()
          where id = ${op.actionId} and status <> 'Closed'`)
      } else if (op.kind === "close") {
        await db.execute(sql`update actions set status = 'Closed', updated_at = now() where id = ${op.actionId} and status <> 'Closed'`)
      }
      await audit({
        barberId: op.barberId,
        entity: "action",
        entityId: actionId,
        action: `takings-gap-action-${op.kind === "create" ? "raised" : op.kind === "update" ? "updated" : "closed"}`,
        summary:
          op.kind === "close"
            ? `Closed data-completion action #${actionId}: all takings for the percentage arrangement are entered and confirmed.`
            : `${op.kind === "create" ? "Raised" : "Updated"} data-completion action #${actionId} for ${p?.name}: ${op.weeks.length} week(s) of takings missing or unconfirmed (owner ${p?.owner.name}).`,
        detail: { ref: takingsGapActionRef(op.barberId), weeks: op.kind === "close" ? [] : op.weeks },
        actor: SYSTEM_ACTOR,
      })
    }
    result.gapActions.push({ kind: op.kind, actionId, barberId: op.barberId, weeks: op.kind === "close" ? 0 : op.weeks.length, owner: p?.owner.name ?? null })
  }
}

// ---------------------------------------------------------------------------
// Register overview (HR page + Muse "register" mode)

export type RegisterRow = {
  barberId: number
  name: string
  active: boolean
  employmentType: EmploymentType | null
  contract: ContractRecord | null
}

export async function loadRegister(): Promise<{ ready: boolean; rows: RegisterRow[] }> {
  if (!(await contractSchemaReady())) return { ready: false, rows: [] }
  const people = await loadSweepPeople(londonToday())
  return { ready: true, rows: people.map((p) => ({ ...p, contract: (p.contract as ContractRecord | null) ?? null })) }
}

export const REGISTER_EXPORT_FIELDS = CONTRACT_FIELDS
