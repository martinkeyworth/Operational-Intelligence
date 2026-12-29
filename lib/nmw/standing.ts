import "server-only"

import { asc, eq, sql } from "drizzle-orm"
import { db } from "@/lib/db"
import { barberPayRates, barbers, user } from "@/lib/db/schema"
import { audit } from "@/lib/hr-audit"
import { apprenticeHolidayWording } from "@/lib/holiday-shared"
import { londonToday } from "@/lib/pay-rates"
import { loadEmploymentStatuses } from "@/lib/people/employment-type"
import {
  STANDING_KIND_LABEL,
  decideStandingConfirm,
  standingState,
  termsFingerprint,
  type ConfirmViewer,
  type StandingKind,
  type StandingRow,
  type StandingSide,
  type StandingSideState,
  type TermsInput,
} from "@/lib/nmw/nmw-shared"

export const STANDING_WRITE_LOCK =
  "Confirmations can only be saved on the live app. This preview shares the live database, so saving is switched off here."

export const standingWriteBlock = (): string | null =>
  process.env.VERCEL_ENV === "production" ? null : STANDING_WRITE_LOCK

export const STANDING_KINDS: StandingKind[] = ["contract", "holidays"]

export const STANDING_STATEMENT: Record<StandingKind, Record<StandingSide, string>> = {
  contract: {
    individual: "I confirm I have received my contract and the terms shown here are correct.",
    hr: "HR confirms the terms shown here match the person's contract.",
  },
  holidays: {
    individual: "I confirm my holiday allowance and contracted hours shown here are correct and as expected.",
    hr: "HR confirms the holiday allowance and contracted hours shown here are correct.",
  },
}

export type StandingKindView = {
  kind: StandingKind
  label: string
  terms: string[]
  fingerprint: string
  individual: StandingSideState
  hr: StandingSideState
}

export type StandingView = {
  barberId: number
  name: string
  subjectUserId: string | null
  loginActive: boolean
  kinds: StandingKindView[]
  schemaReady: boolean
}

async function schemaReady(): Promise<boolean> {
  const res = await db.execute(sql`select to_regclass('public.standing_confirmations') is not null as ok`)
  const row = (res as unknown as { rows: { ok: boolean }[] }).rows?.[0]
  return Boolean(row?.ok)
}

async function loadTerms(barberId: number) {
  const [b] = await db
    .select({
      id: barbers.id,
      name: barbers.name,
      userId: barbers.userId,
      isApprentice: barbers.isApprentice,
      apprenticeStartDate: barbers.apprenticeStartDate,
      holidayAllowance: barbers.holidayAllowance,
    })
    .from(barbers)
    .where(eq(barbers.id, barberId))
  if (!b) return null

  const [rates, statuses, login] = await Promise.all([
    db
      .select({ effectiveFrom: barberPayRates.effectiveFrom, hourlyRate: barberPayRates.hourlyRate, contractedHours: barberPayRates.contractedHours })
      .from(barberPayRates)
      .where(eq(barberPayRates.barberId, barberId))
      .orderBy(asc(barberPayRates.effectiveFrom)),
    loadEmploymentStatuses(londonToday(), [barberId]),
    b.userId ? db.select({ suspendedAt: user.suspendedAt }).from(user).where(eq(user.id, b.userId)) : Promise.resolve([]),
  ])
  const kind = statuses.get(barberId)?.kind ?? "unevidenced"
  const terms: TermsInput = {
    isApprentice: b.isApprentice,
    apprenticeStartDate: b.apprenticeStartDate ? String(b.apprenticeStartDate) : null,
    employmentType: kind === "unevidenced" ? null : kind,
    holidayAllowance: b.holidayAllowance,
    payRates: rates.map((r) => ({
      effectiveFrom: String(r.effectiveFrom),
      hourlyRate: Number(r.hourlyRate),
      contractedHours: r.contractedHours == null ? null : Number(r.contractedHours),
    })),
  }
  const loginActive = Boolean(b.userId && login.length && !login[0].suspendedAt)
  return { b, terms, loginActive }
}

const gbp = (n: number) => `£${n.toFixed(2)}`

function termLines(kind: StandingKind, t: TermsInput): string[] {
  const rates = t.payRates.length
    ? t.payRates.map((r) => `From ${r.effectiveFrom}: ${gbp(r.hourlyRate)}/h${r.contractedHours == null ? "" : `, ${r.contractedHours}h/week`}`)
    : ["No pay rate recorded"]
  if (kind === "contract")
    return [
      `Type: ${t.isApprentice ? "Apprentice" : "Not an apprentice"}${t.employmentType ? ` · ${t.employmentType}` : " · employment type not evidenced"}`,
      t.isApprentice ? `Apprenticeship start: ${t.apprenticeStartDate ?? "not recorded"}` : null,
      ...rates,
    ].filter((x): x is string => Boolean(x))
  const hours = t.payRates.filter((r) => r.contractedHours != null)
  return [
    t.isApprentice
      ? apprenticeHolidayWording(hours.length ? hours[hours.length - 1].contractedHours : null)
      : `Holiday allowance: ${t.holidayAllowance ?? "not recorded"} days *suggested`,
    ...(hours.length ? hours.map((r) => `From ${r.effectiveFrom}: ${r.contractedHours}h/week contracted`) : ["No contracted hours recorded"]),
  ]
}

export async function loadStanding(barberId: number): Promise<StandingView | null> {
  const loaded = await loadTerms(barberId)
  if (!loaded) return null
  const { b, terms, loginActive } = loaded
  const ready = await schemaReady()

  let rows: StandingRow[] = []
  if (ready) {
    const res = await db.execute(sql`
      select kind, side, fingerprint, confirmed_by_name as "byName", confirmed_at as at
      from standing_confirmations where barber_id = ${barberId} order by confirmed_at desc`)
    rows = ((res as unknown as { rows: { kind: StandingKind; side: StandingSide; fingerprint: string; byName: string; at: Date | string }[] }).rows ?? []).map((r) => ({
      ...r,
      at: new Date(r.at).toISOString(),
    }))
  }

  const unable = !b.userId ? "No login — the person can't confirm in the app. HR records an exception instead." : !loginActive ? "Login suspended — the person can't confirm in the app." : null

  return {
    barberId: b.id,
    name: b.name,
    subjectUserId: b.userId,
    loginActive,
    schemaReady: ready,
    kinds: STANDING_KINDS.map((kind) => {
      const fp = termsFingerprint(kind, terms)
      return {
        kind,
        label: STANDING_KIND_LABEL[kind],
        terms: termLines(kind, terms),
        fingerprint: fp,
        individual: standingState(kind, "individual", fp, rows, unable),
        hr: standingState(kind, "hr", fp, rows, null),
      }
    }),
  }
}

/**
 * Records one side for the CURRENT terms. The terms fingerprint is recomputed here
 * (never taken from the form) so a confirmation always matches what is on file now.
 * confirmed_at is set by the database trigger to now(): no backdating is possible.
 */
export async function recordStanding(
  barberId: number,
  kind: StandingKind,
  side: StandingSide,
  viewer: ConfirmViewer & { name: string },
  shownFingerprint: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const lock = standingWriteBlock()
  if (lock) return { ok: false, error: lock }
  if (!STANDING_KINDS.includes(kind) || (side !== "individual" && side !== "hr")) return { ok: false, error: "Unknown confirmation." }

  const view = await loadStanding(barberId)
  if (!view) return { ok: false, error: "Unknown person." }
  if (!view.schemaReady) return { ok: false, error: "Confirmations are not available yet." }

  const decision = decideStandingConfirm(viewer, { userId: view.subjectUserId, loginActive: view.loginActive }, side)
  if (!decision.ok) return { ok: false, error: decision.reason }

  const k = view.kinds.find((x) => x.kind === kind)!
  if (k.fingerprint !== shownFingerprint)
    return { ok: false, error: "The terms changed while this page was open. Reload and check them again before confirming." }
  if (k[side].state === "confirmed") return { ok: false, error: "Already confirmed for these terms." }

  const loaded = await loadTerms(barberId)
  const statement = STANDING_STATEMENT[kind][side]
  try {
    await db.execute(sql`
      insert into standing_confirmations (barber_id, kind, side, fingerprint, terms, statement, confirmed_by_user_id, confirmed_by_name)
      values (${barberId}, ${kind}, ${side}, ${k.fingerprint}, ${JSON.stringify(loaded!.terms)}::jsonb, ${statement}, ${viewer.userId}, ${viewer.name})`)
  } catch (e) {
    const msg = e instanceof Error ? e.message : ""
    if (msg.includes("must be made by the person themselves")) return { ok: false, error: "Only the person themselves can give this confirmation." }
    if (msg.includes("cannot confirm their own record")) return { ok: false, error: "HR cannot confirm their own record — another HR lead must." }
    return { ok: false, error: "Could not save the confirmation." }
  }

  await audit({
    barberId,
    entity: "standing-confirmation",
    action: `${kind}-${side}-confirmed`,
    summary: `${STANDING_KIND_LABEL[kind]} — ${side === "hr" ? "HR" : "individual"} side confirmed by ${viewer.name}`,
    actor: { id: viewer.userId, name: viewer.name },
  })
  return { ok: true }
}
