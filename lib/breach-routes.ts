import "server-only"
import { sql } from "drizzle-orm"
import { db } from "@/lib/db"
import { londonToday } from "@/lib/dates-shared"
import { getHolidayRecord } from "@/lib/holiday"
import { getMyPayTerms } from "@/lib/pay-rates"
import { getOutstandingWages } from "@/lib/wages"
import { loadEmploymentStatuses } from "@/lib/people/employment-type"
import { loadBreaches, type BreachRow } from "@/lib/hr-exception-breach"
import { createInvoiceForTermination, terminationInvoiceSchemaReady, type CreateInvoiceResult } from "@/lib/termination-invoices"
import { dispatchTerminationInvoice } from "@/lib/termination-invoice-dispatch"
import {
  STATUS_LABEL,
  buildPolicePack,
  finalPayCalc,
  finalPayText,
  flowFor,
  p45RequestText,
  policePackText,
  routeActions,
  routeFor,
  selfEmployedNoticeText,
  chargeFor,
  termsInForce,
  type ActionSpec,
  type BreachType,
  type ChargeResult,
  type ContractTerms,
  type ContractTermsInput,
  type PackAmounts,
  type PackPerson,
  type PackRecord,
  type Reporter,
  type RouteKind,
  type RouteStatus,
} from "@/lib/breach-routes-shared"

type Row = Record<string, unknown>
const rowsOf = (res: unknown) => ((res as { rows?: Row[] }).rows ?? []) as Row[]
const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null)
const pence = (pounds: number | null | undefined) => (pounds == null ? null : Math.round(pounds * 100))

/** HR action owners for every generated item: Luke (owner) + Cosmin (co-owner). Never Martin. */
export const ROUTE_OWNER_EMAILS = ["luke@lessthanzerobarbers.com", "cosmin@lessthanzerobarbers.com"] as const

export async function breachRoutesSchemaReady(): Promise<boolean> {
  try {
    const res = await db.execute(sql`
      select to_regclass('public.breach_routes') is not null
         and to_regclass('public.person_contract_terms') is not null
         and exists (select 1 from information_schema.columns where table_name = 'breaches' and column_name = 'breach_type') as ready
    `)
    return Boolean(rowsOf(res)[0]?.ready)
  } catch {
    return false
  }
}

// ---- Contract terms ---------------------------------------------------------------

function toTerms(r: Row): ContractTerms {
  const basis = r.interest_basis as string | null
  const n = (v: unknown) => (v == null ? null : Number(v))
  return {
    id: Number(r.id),
    effectiveFrom: String(r.effective_from),
    noticePeriodDays: n(r.notice_period_days),
    terminationClause: (r.termination_clause as string | null) ?? null,
    immediateTerminationUnpaidFees: Boolean(r.immediate_termination_unpaid_fees),
    interest:
      basis === "annual-over-base"
        ? {
            basis,
            percent: Number(r.interest_percent),
            baseRateLabel: String(r.base_rate_label),
            baseRatePercent: Number(r.base_rate_percent),
            afterDays: Number(r.interest_after_days),
          }
        : basis === "fixed-percent"
          ? { basis, percent: Number(r.interest_percent) }
          : null,
    deductionsClause: (r.deductions_clause as string | null) ?? null,
    sourceNote: String(r.source_note),
    recordedByName: String(r.recorded_by_name),
  }
}

export async function loadContractTerms(barberId: number): Promise<ContractTerms[]> {
  if (!(await breachRoutesSchemaReady())) return []
  const res = await db.execute(sql`
    select *, to_char(effective_from, 'YYYY-MM-DD') as effective_from
    from person_contract_terms where barber_id = ${barberId} order by effective_from desc, id desc
  `)
  return rowsOf(res).map(toTerms)
}

export async function recordContractTerms(input: { barberId: number; value: ContractTermsInput; actor: { id: string; name: string } }) {
  const v = input.value
  const i = v.interest
  const res = await db.execute(sql`
    insert into person_contract_terms (barber_id, effective_from, notice_period_days, termination_clause,
      immediate_termination_unpaid_fees, interest_basis, interest_percent, base_rate_label, base_rate_percent,
      interest_after_days, deductions_clause, source_note, recorded_by_user_id, recorded_by_name)
    values (${input.barberId}, ${v.effectiveFrom}::date, ${v.noticePeriodDays}, ${v.terminationClause},
      ${v.immediateTerminationUnpaidFees}, ${i?.basis ?? null}, ${i?.percent ?? null},
      ${i?.basis === "annual-over-base" ? i.baseRateLabel : null}, ${i?.basis === "annual-over-base" ? i.baseRatePercent : null},
      ${i?.basis === "annual-over-base" ? i.afterDays : null}, ${v.deductionsClause}, ${v.sourceNote},
      ${input.actor.id}, ${input.actor.name})
    returning id
  `)
  return { id: Number(rowsOf(res)[0].id) }
}

/** The late charge for a new breach: contract terms in force on the placement date, else the app default. */
export async function chargeForNewBreach(barberId: number, amountOwingPence: number, weekEnding: string | null, placedOn: string) {
  const terms = termsInForce(await loadContractTerms(barberId), placedOn)
  return chargeFor(amountOwingPence, terms, weekEnding ?? placedOn, placedOn)
}

// ---- Live sources -----------------------------------------------------------------

async function reporters(): Promise<(Reporter & { id: string })[]> {
  const res = await db.execute(sql`
    select id, name, email from "user" where lower(email) in (${sql.join(ROUTE_OWNER_EMAILS.map((e) => sql`${e}`), sql`, `)})
  `)
  const rows = rowsOf(res)
  return ROUTE_OWNER_EMAILS.flatMap((e) => {
    const r = rows.find((x) => String(x.email).toLowerCase() === e)
    return r ? [{ id: String(r.id), name: String(r.name), email: String(r.email), role: e.startsWith("luke") ? "HR lead" : "COO / HR" }] : []
  })
}

async function personAndSite(barberId: number) {
  const res = await db.execute(sql`
    select b.id, b.name, b.role, b.home_address, b.phone, to_char(b.date_of_birth, 'YYYY-MM-DD') as dob,
           to_char(coalesce(b.apprentice_start_date, b.start_date), 'YYYY-MM-DD') as employed_from,
           s.name as site_name, s.location as site_location
    from barbers b left join sites s on s.id = b.site_id where b.id = ${barberId}
  `)
  const r = rowsOf(res)[0]
  if (!r) return null
  const person: PackPerson = {
    barberId,
    name: String(r.name),
    role: (r.role as string | null) ?? null,
    siteName: (r.site_name as string | null) ?? null,
    homeAddress: (r.home_address as string | null) ?? null,
    phone: (r.phone as string | null) ?? null,
    dateOfBirth: (r.dob as string | null) ?? null,
  }
  return {
    person,
    employedFrom: (r.employed_from as string | null) ?? null,
    site: r.site_name ? { name: String(r.site_name), location: (r.site_location as string | null) ?? null } : null,
  }
}

async function weekRecords(barberId: number, weekEnding: string | null): Promise<PackRecord[]> {
  if (!weekEnding) return [{ label: "Weekly records", detail: "No week ending recorded on the breach — attach the weeks concerned." }]
  const out: PackRecord[] = []
  const t = await db.execute(sql`
    select cash, card, cash_rent, card_rent, to_char(week_ending, 'YYYY-MM-DD') as we
    from weekly_takings where barber_id = ${barberId} and week_ending = ${weekEnding}::date
  `)
  for (const r of rowsOf(t)) {
    const rent = Number(r.cash_rent ?? 0) + Number(r.card_rent ?? 0)
    out.push({
      label: `Weekly takings w/e ${r.we}`,
      detail: `cash £${Number(r.cash ?? 0).toFixed(2)}, card £${Number(r.card ?? 0).toFixed(2)}; RTB due £${rent.toFixed(2)} (cash £${Number(r.cash_rent ?? 0).toFixed(2)} + card £${Number(r.card_rent ?? 0).toFixed(2)})`,
    })
  }
  const w = await db.execute(sql`
    select gross_pay from apprentice_wage_records where barber_id = ${barberId} and week_ending = ${weekEnding}::date
  `).catch(() => ({ rows: [] }))
  for (const r of rowsOf(w)) out.push({ label: `Wage record w/e ${weekEnding}`, detail: `gross £${Number(r.gross_pay ?? 0).toFixed(2)}` })
  if (!out.length) out.push({ label: `Records w/e ${weekEnding}`, detail: "No weekly takings or wage record found in the app for this week." })
  return out
}

function amountsFor(b: BreachRow, paidPence: number, balancePence: number): PackAmounts {
  return {
    relatesTo: b.relatesTo,
    periodLabel: b.periodLabel,
    weekEnding: b.weekEnding,
    amountOwingPence: b.amountOwingPence,
    chargePence: b.chargePence,
    chargeLabel: b.chargeLabel ?? "10% of amount owing — app default",
    paidPence,
    balancePence,
  }
}

async function finalPayInputs(barberId: number, terminationDate: string, employedFrom: string | null, terms: ContractTerms | null, breachBalancePence: number) {
  const [payTerms, holiday, wages, sick] = await Promise.all([
    getMyPayTerms(barberId).catch(() => null),
    getHolidayRecord(barberId, terminationDate).catch(() => null),
    getOutstandingWages().catch(() => []),
    db.execute(sql`select count(*)::int as n from sickness_absences where barber_id = ${barberId} and confirmed_at is null`).catch(() => ({ rows: [{ n: 0 }] })),
  ])
  const rate = payTerms?.current ?? null
  return {
    terminationDate,
    employedFrom: holiday?.employedFrom ?? employedFrom,
    hourlyRatePence: pence(rate?.hourlyRate),
    contractedWeeklyHours: rate?.contractedHours ?? null,
    wagesOwed: wages
      .filter((w) => w.barberId === barberId && w.balance != null && w.balance > 0)
      .map((w) => ({ weekEnding: w.weekEnding, owedPence: Math.round((w.balance ?? 0) * 100) })),
    holidayRemainingHours: holiday?.balance.remainingAccruedHours ?? null,
    holidayRatePence: null,
    openSickness: Number(rowsOf(sick)[0]?.n ?? 0) > 0,
    terms,
    breachBalancePence,
  }
}

// ---- Generation -------------------------------------------------------------------

export type RouteDocument = { title: string; text: string }

type Generated = { route: RouteKind; pack: Record<string, unknown>; documents: RouteDocument[]; inputs: Record<string, unknown>; forceName: string | null; terminationDate: string | null; noticeDate: string | null }

async function generate(
  b: BreachRow,
  route: RouteKind,
  ctx: { asOf: string; bankEvidence: string | null; terminationDate?: string; noticeDate?: string },
): Promise<Generated> {
  const src = await personAndSite(b.barberId)
  if (!src) throw new Error("Person not found")
  const ledger = (await loadBreaches([b.barberId])).get(b.barberId)?.ledger.breaches.find((x) => x.id === b.id)
  const paid = ledger?.paidPence ?? 0
  const balance = ledger?.balancePence ?? b.amountOwingPence + b.chargePence
  const amounts = amountsFor(b, paid, balance)
  const owners = await reporters()
  const terms = termsInForce(await loadContractTerms(b.barberId), ctx.asOf)
  const inputs = { asOf: ctx.asOf, bankEvidence: ctx.bankEvidence, termsId: terms?.id ?? null, amounts }

  if (route === "police") {
    const pack = buildPolicePack({
      ref: b.noticeRef,
      generatedOn: ctx.asOf,
      person: src.person,
      site: src.site,
      reporters: owners,
      amounts,
      records: await weekRecords(b.barberId, b.weekEnding),
      reason: b.reason,
      bankEvidence: ctx.bankEvidence,
    })
    return { route, pack, documents: [{ title: "Police / Action Fraud report pack", text: policePackText(pack) }], inputs, forceName: pack.force?.name ?? null, terminationDate: null, noticeDate: null }
  }

  if (route === "termination-employed") {
    const terminationDate = ctx.terminationDate ?? ctx.asOf
    const fp = await finalPayInputs(b.barberId, terminationDate, src.employedFrom, terms, balance)
    const calc = finalPayCalc(fp)
    return {
      route,
      pack: { kind: "termination-employed", terminationDate, finalPay: calc, terms, gaps: calc.gaps },
      documents: [
        { title: "Termination record and final pay", text: finalPayText({ ref: b.noticeRef, personName: src.person.name, terminationDate, calc }) },
        { title: "P45 request to payroll (draft)", text: p45RequestText({ personName: src.person.name, terminationDate, ref: b.noticeRef, finalPayPence: calc.totalPence, senderNames: owners.map((o) => o.name) }) },
      ],
      inputs: { ...inputs, finalPayInputs: fp },
      forceName: null,
      terminationDate,
      noticeDate: null,
    }
  }

  const noticeDate = ctx.noticeDate ?? ctx.asOf
  const charge = chargeFor(b.amountOwingPence, terms, b.weekEnding ?? b.placedAt.slice(0, 10), noticeDate)
  const notice = selfEmployedNoticeText({ ref: b.noticeRef, personName: src.person.name, noticeDate, terms, amounts, charge, issuerNames: owners.map((o) => o.name) })
  return {
    route,
    pack: { kind: "termination-self-employed", noticeDate, paymentDue: notice.paymentDue, terminationDate: notice.terminationDate, charge, terms, gaps: notice.gaps },
    documents: [{ title: "Termination of contract notice and statement of monies outstanding (draft)", text: notice.text }],
    inputs,
    forceName: null,
    terminationDate: notice.terminationDate,
    noticeDate,
  }
}

const joinDocs = (docs: RouteDocument[]) => docs.map((d) => `=== ${d.title} ===\n\n${d.text}`).join("\n\n")

async function createActions(specs: ActionSpec[], actorId: string): Promise<number[]> {
  const owners = await reporters()
  const [owner, ...co] = owners
  if (!owner) throw new Error("HR action owners (Luke / Cosmin) not found")
  const ids: number[] = []
  for (const s of specs) {
    const existing = rowsOf(await db.execute(sql`select id from actions where source_note = ${s.key} order by id limit 1`))[0]
    if (existing) {
      ids.push(Number(existing.id))
      continue
    }
    const res = await db.execute(sql`
      insert into actions (title, description, function_area, owner, owner_user_id, co_owner_user_ids, priority, status, rag,
        due_date, entry_type, checklist, source_note, created_by_user_id)
      values (${s.title}, ${s.description}, 'HR', ${owner.name}, ${owner.id},
        ${sql.raw(`ARRAY[${co.map((c) => `'${c.id.replace(/'/g, "''")}'`).join(",")}]::text[]`)},
        'High', 'Open', 'amber', ${s.dueDate}::date, 'Action',
        ${JSON.stringify(s.checklist.map((label) => ({ label, done: false })))}::jsonb, ${s.key}, ${actorId})
      returning id
    `)
    ids.push(Number(rowsOf(res)[0].id))
  }
  return ids
}

/**
 * The flag "handles the rest": generate the route for a typed breach and its
 * owned actions. Idempotent — safe to re-run if a previous attempt stopped part way.
 */
export async function createRouteForBreach(input: {
  breachId: number
  barberId: number
  breachType: BreachType
  bankEvidence: string | null
  actor: { id: string; name: string }
}): Promise<{ ok: true; routeId: number; route: RouteKind; actionIds: number[] } | { ok: false; error: string }> {
  const b = (await loadBreaches([input.barberId])).get(input.barberId)?.breaches.find((x) => x.id === input.breachId)
  if (!b) return { ok: false, error: "Breach not found." }
  const employment = (await loadEmploymentStatuses(londonToday(), [input.barberId])).get(input.barberId)?.kind ?? "unevidenced"
  const chosen = routeFor(input.breachType, employment)
  if (!chosen.ok) return chosen
  const asOf = b.placedAt.slice(0, 10)

  let row = rowsOf(await db.execute(sql`select id, status, action_ids from breach_routes where breach_id = ${b.id}`))[0]
  if (!row) {
    const g = await generate(b, chosen.route, { asOf, bankEvidence: input.bankEvidence })
    const res = await db.execute(sql`
      insert into breach_routes (breach_id, barber_id, route, status, inputs, pack, draft_text, notice_date, termination_date,
        created_by_user_id, created_by_name)
      values (${b.id}, ${b.barberId}, ${g.route}, 'flagged', ${JSON.stringify(g.inputs)}::jsonb,
        ${JSON.stringify({ ...g.pack, documents: g.documents, forceName: g.forceName })}::jsonb, ${joinDocs(g.documents)},
        ${g.noticeDate}::date, ${g.terminationDate}::date, ${input.actor.id}, ${input.actor.name})
      on conflict (breach_id) do nothing
      returning id, status, action_ids
    `)
    row = rowsOf(res)[0] ?? rowsOf(await db.execute(sql`select id, status, action_ids from breach_routes where breach_id = ${b.id}`))[0]
  }
  const routeId = Number(row.id)
  const packRow = rowsOf(await db.execute(sql`select pack->>'forceName' as force from breach_routes where id = ${routeId}`))[0]
  const specs = routeActions(chosen.route, {
    ref: b.noticeRef,
    personName: (await personAndSite(b.barberId))?.person.name ?? `#${b.barberId}`,
    placedOn: asOf,
    barberId: b.barberId,
    forceName: (packRow?.force as string | null) ?? null,
  })
  const actionIds = await createActions(specs, input.actor.id)
  if (row.status === "flagged") {
    await db.execute(sql`
      update breach_routes set status = ${chosen.route === "police" ? "pack-ready" : "drafted"}, pack_ready_at = now(),
        action_ids = ${sql.raw(`ARRAY[${actionIds.join(",")}]::int[]`)}
      where id = ${routeId} and status = 'flagged'
    `)
  }
  return { ok: true, routeId, route: chosen.route, actionIds }
}

// ---- Loading for the panel --------------------------------------------------------

export type RouteView = {
  id: number
  breachId: number
  route: RouteKind
  status: RouteStatus
  statusLabel: string
  flow: { status: RouteStatus; label: string; done: boolean }[]
  documents: RouteDocument[]
  issuedText: string | null
  gaps: string[]
  actionIds: number[]
  policeReference: string | null
  noticeDate: string | null
  terminationDate: string | null
  flaggedAt: string
  packReadyAt: string | null
  submittedAt: string | null
  submittedByName: string | null
  referenceRecordedAt: string | null
  referenceRecordedByName: string | null
  issuedAt: string | null
  issuedByName: string | null
}

export async function loadRoutes(barberId: number): Promise<Map<number, RouteView>> {
  const out = new Map<number, RouteView>()
  if (!(await breachRoutesSchemaReady())) return out
  const res = await db.execute(sql`
    select *, to_char(notice_date, 'YYYY-MM-DD') as notice_date, to_char(termination_date, 'YYYY-MM-DD') as termination_date
    from breach_routes where barber_id = ${barberId}
  `)
  for (const r of rowsOf(res)) {
    const route = r.route as RouteKind
    const status = r.status as RouteStatus
    const flow = flowFor(route)
    const pack = (r.pack ?? {}) as { documents?: RouteDocument[]; gaps?: string[] }
    out.set(Number(r.breach_id), {
      id: Number(r.id),
      breachId: Number(r.breach_id),
      route,
      status,
      statusLabel: STATUS_LABEL[status],
      flow: flow.map((s) => ({ status: s, label: STATUS_LABEL[s], done: flow.indexOf(s) <= flow.indexOf(status) })),
      documents: pack.documents ?? [{ title: "Draft", text: String(r.draft_text) }],
      issuedText: (r.issued_text as string | null) ?? null,
      gaps: pack.gaps ?? [],
      actionIds: ((r.action_ids as number[] | null) ?? []).map(Number),
      policeReference: (r.police_reference as string | null) ?? null,
      noticeDate: (r.notice_date as string | null) ?? null,
      terminationDate: (r.termination_date as string | null) ?? null,
      flaggedAt: iso(r.flagged_at)!,
      packReadyAt: iso(r.pack_ready_at),
      submittedAt: iso(r.submitted_at),
      submittedByName: (r.submitted_by_name as string | null) ?? null,
      referenceRecordedAt: iso(r.reference_recorded_at),
      referenceRecordedByName: (r.reference_recorded_by_name as string | null) ?? null,
      issuedAt: iso(r.issued_at),
      issuedByName: (r.issued_by_name as string | null) ?? null,
    })
  }
  return out
}

async function routeRow(routeId: number) {
  return rowsOf(await db.execute(sql`select * from breach_routes where id = ${routeId}`))[0] ?? null
}

/** Tick checklist items (by index) on the route's actions; optionally close them and set the reference. */
async function updateActions(actionIds: number[], opts: { tick: (label: string, i: number) => boolean; close?: boolean; reference?: string }) {
  for (const id of actionIds) {
    const r = rowsOf(await db.execute(sql`select checklist from actions where id = ${id}`))[0]
    if (!r) continue
    const list = ((r.checklist as { label: string; done: boolean }[] | null) ?? []).map((c, i) => ({ ...c, done: c.done || opts.tick(c.label, i) }))
    await db.execute(sql`
      update actions set checklist = ${JSON.stringify(list)}::jsonb, updated_at = now()
        ${opts.reference ? sql`, external_reference = ${opts.reference}` : sql``}
        ${opts.close ? sql`, status = 'Closed', rag = 'green'` : sql``}
      where id = ${id}
    `)
  }
}

export async function markRouteSubmitted(routeId: number, actor: { name: string }) {
  const r = await routeRow(routeId)
  if (!r || r.route !== "police") return { ok: false as const, error: "Report route not found." }
  if (r.status !== "pack-ready") return { ok: false as const, error: "Only a ready pack can be marked as submitted." }
  await db.execute(sql`update breach_routes set status = 'submitted', submitted_at = now(), submitted_by_name = ${actor.name} where id = ${routeId} and status = 'pack-ready'`)
  await updateActions(((r.action_ids as number[]) ?? []).map(Number), { tick: (_l, i) => i <= 2 })
  return { ok: true as const, breachId: Number(r.breach_id), barberId: Number(r.barber_id) }
}

export async function recordPoliceReference(routeId: number, reference: string, actor: { name: string }) {
  const r = await routeRow(routeId)
  if (!r || r.route !== "police") return { ok: false as const, error: "Report route not found." }
  if (r.status !== "submitted") return { ok: false as const, error: "Mark the report as submitted before recording its reference." }
  await db.execute(sql`
    update breach_routes set status = 'reference-recorded', police_reference = ${reference},
      reference_recorded_at = now(), reference_recorded_by_name = ${actor.name}
    where id = ${routeId} and status = 'submitted'
  `)
  await updateActions(((r.action_ids as number[]) ?? []).map(Number), { tick: () => true, close: true, reference })
  return { ok: true as const, breachId: Number(r.breach_id), barberId: Number(r.barber_id) }
}

/** HR record that they issued the termination drafts themselves. Documents are regenerated for the real dates. */
export async function recordTerminationIssued(routeId: number, dates: { noticeDate: string; terminationDate: string | null }, actor: { id: string; name: string }) {
  const r = await routeRow(routeId)
  if (!r || r.route === "police") return { ok: false as const, error: "Termination route not found." }
  if (r.status !== "drafted") return { ok: false as const, error: "Only drafted terminations can be recorded as issued." }
  const barberId = Number(r.barber_id)
  const b = (await loadBreaches([barberId])).get(barberId)?.breaches.find((x) => x.id === Number(r.breach_id))
  if (!b) return { ok: false as const, error: "Breach not found." }
  const route = r.route as RouteKind
  const g = await generate(b, route, {
    asOf: dates.noticeDate,
    bankEvidence: null,
    noticeDate: dates.noticeDate,
    terminationDate: route === "termination-employed" ? (dates.terminationDate ?? dates.noticeDate) : undefined,
  })
  await db.execute(sql`
    update breach_routes set status = 'issued', issued_at = now(), issued_by_name = ${actor.name},
      issued_text = ${joinDocs(g.documents)}, notice_date = ${dates.noticeDate}::date, termination_date = ${g.terminationDate}::date
    where id = ${routeId} and status = 'drafted'
  `)
  await updateActions(((r.action_ids as number[]) ?? []).map(Number), { tick: () => true, close: true })
  const invoice = await raiseTerminationInvoice(routeId, b.id, barberId, route, g, actor)
  return { ok: true as const, breachId: b.id, barberId, terminationDate: g.terminationDate, invoice }
}

/**
 * Self-employed terminations raise their invoice as part of being issued.
 * Employed terminations return "none" (final pay / P45 route). A failure here
 * never undoes the issued termination; HR can retry from the breach panel.
 */
async function raiseTerminationInvoice(
  routeId: number,
  breachId: number,
  barberId: number,
  route: RouteKind,
  g: Generated,
  actor: { id: string; name: string },
): Promise<CreateInvoiceResult | { kind: "error"; error: string }> {
  try {
    if (route === "termination-self-employed" && !(await terminationInvoiceSchemaReady())) return { kind: "none", reason: "The invoice tables have not been created yet." }
    const charge = (g.pack.charge as ChargeResult | undefined) ?? { basis: "app-default" as const, label: "10% of amount owing — app default" }
    const created = await createInvoiceForTermination({
      routeId,
      breachId,
      barberId,
      route,
      terminationDate: g.terminationDate,
      amounts: g.inputs.amounts as PackAmounts,
      charge,
      actor,
    })
    if (created.kind === "created" || created.kind === "exists") await dispatchCreatedInvoice(created.invoiceId, breachId, actor)
    return created
  } catch (e) {
    console.error("[breach-routes] invoice failed", e)
    return { kind: "error", error: "The termination was recorded but its invoice could not be raised. Use “Raise invoice” on the breach to retry." }
  }
}

/** Retry for a self-employed termination already issued without its invoice. Uses the stored issued figures. */
export async function retryTerminationInvoice(routeId: number, actor: { id: string; name: string }) {
  const r = await routeRow(routeId)
  if (!r || r.route !== "termination-self-employed") return { kind: "none" as const, reason: "Only self-employed terminations are invoiced." }
  if (r.status !== "issued") return { kind: "none" as const, reason: "Record the termination as issued first; the invoice is raised then." }
  const barberId = Number(r.barber_id)
  const b = (await loadBreaches([barberId])).get(barberId)?.breaches.find((x) => x.id === Number(r.breach_id))
  if (!b) return { kind: "none" as const, reason: "Breach not found." }
  const noticeDate = r.notice_date ? new Date(r.notice_date as string).toISOString().slice(0, 10) : londonToday()
  const g = await generate(b, "termination-self-employed", { asOf: noticeDate, bankEvidence: null, noticeDate })
  return raiseTerminationInvoice(routeId, b.id, barberId, "termination-self-employed", g, actor)
}

/** Dispatch a freshly created termination invoice (email, print and post, or held on the fraud route). A dispatch problem never undoes the termination. */
async function dispatchCreatedInvoice(invoiceId: number, breachId: number, actor: { id: string; name: string }) {
  const breachType = await db
    .execute(sql`select breach_type from breaches where id = ${breachId}`)
    .then((res) => String(rowsOf(res)[0]?.breach_type ?? ""))
    .catch(() => "")
  try {
    await dispatchTerminationInvoice({ invoiceId, breachType: breachType || null, actor })
  } catch (e) {
    console.error("[breach-routes] invoice dispatch failed", e)
  }
}
