import Link from "next/link"
import { requireUser } from "@/lib/access"
import { isHrUser } from "@/lib/access-rules"
import { AppShell } from "@/components/app-shell"
import { AccessNotice } from "@/components/access-notice"
import { PageHeader } from "@/components/ui-bits"
import { loadPayOversight, type PersonPayTimeline } from "@/lib/pay-oversight"
import { breachExcludedBarberIds, loadBreaches } from "@/lib/hr-exception-breach"
import { breachEligible, canPlaceBreach, fmtPence } from "@/lib/breach-shared"
import {
  countByOwner,
  countHalfConfirmed,
  DUAL_LABEL,
  isHalfConfirmed,
  type OversightCategory,
  type OversightItem,
  type SideState,
} from "@/lib/pay-oversight-shared"
import { Download } from "lucide-react"
import { PayConfirmRequestButton } from "@/components/pay/pay-confirm-request-button"
import { loginPersonFor, requestHistoryFor } from "@/lib/pay-confirm-request"
import { maskEmail, requestWeeks } from "@/lib/pay-confirm-request-shared"

export const dynamic = "force-dynamic"

const ORDER: OversightCategory[] = ["Half-confirmed", "Hours", "Pay confirmation", "TaxAssist", "Payslip", "Pay terms", "Scope"]

const day = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/London" }) : ""

export default async function PayOversightPage({ searchParams }: { searchParams: Promise<{ filter?: string }> }) {
  const user = await requireUser()
  if (!isHrUser(user))
    return (
      <AccessNotice
        user={user}
        meta="Oversight"
        title="Pay oversight"
        reason="Pay oversight is for HR (Martin, Cosmin, Luke). Your own pay items are in My actions."
      />
    )

  const halfOnly = (await searchParams).filter === "half"
  const [{ items, timelines }, breaches, breachExcluded] = await Promise.all([
    loadPayOversight(),
    loadBreaches().catch(() => new Map()),
    breachExcludedBarberIds(),
  ])
  const breachPeople = breachEligible(
    timelines.map((t) => t.person),
    breachExcluded,
  )
  const canBreach = canPlaceBreach(user)
  const open = items.filter((i) => i.owner !== "Record only")
  const halfCount = countHalfConfirmed(timelines)
  const shown = halfOnly ? items.filter((i) => i.category === "Half-confirmed") : items
  const groups = ORDER.map((c) => ({ c, list: shown.filter((i) => i.category === c) })).filter((g) => g.list.length)

  return (
    <AppShell user={user}>
      <PageHeader
        meta="Oversight · HR / manager"
        title="Pay oversight"
        subtitle={`${open.length} open across the team. These are other people's actions — they are not added to your My actions. HR sees and chases; it cannot confirm for anyone.`}
      />
      <div className="flex flex-col gap-6 px-5 py-6 md:px-8">
        <nav aria-label="Filter" className="flex flex-wrap gap-2">
          <Link
            href="/pay-oversight"
            aria-current={!halfOnly ? "page" : undefined}
            className={`rounded-md border border-border px-3 py-1.5 text-sm ${!halfOnly ? "bg-primary text-primary-foreground" : "bg-card text-foreground hover:bg-muted"}`}
          >
            All items
          </Link>
          <Link
            href="/pay-oversight?filter=half"
            aria-current={halfOnly ? "page" : undefined}
            className={`rounded-md border border-border px-3 py-1.5 text-sm ${halfOnly ? "bg-primary text-primary-foreground" : "bg-card text-foreground hover:bg-muted"}`}
          >
            Half-confirmed weeks <span className="font-mono tabular-nums">({halfCount})</span>
          </Link>
        </nav>

        {!halfOnly && (
          <section aria-labelledby="by-owner" className="rounded-lg border border-border bg-card">
            <header className="flex flex-col gap-2 border-b border-border px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
              <h2 id="by-owner" className="text-base font-semibold text-foreground">Awaiting whom</h2>
              <a href="/api/hr/pay-audit" className="inline-flex items-center gap-1.5 text-sm font-medium text-foreground hover:underline">
                <Download className="h-4 w-4" aria-hidden="true" /> HMRC pay audit CSV
              </a>
            </header>
            <ul className="flex flex-col divide-y divide-border">
              {countByOwner(open).map((o) => (
                <li key={o.owner} className="flex items-center justify-between gap-3 px-4 py-2 text-sm">
                  <span className="text-foreground">{o.owner}</span>
                  <span className="font-mono tabular-nums text-muted-foreground">{o.count}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {user.isOwner && !halfOnly && <RequestPanel timelines={timelines} />}

        <DualTable timelines={timelines} halfOnly={halfOnly} />

        {groups.map((g) => (
          <Group key={g.c} category={g.c} items={g.list} />
        ))}
        <section aria-labelledby="breaches" className="rounded-lg border border-border bg-card">
          <header className="flex flex-col gap-1 border-b border-border px-4 py-3">
            <h2 id="breaches" className="text-base font-semibold text-foreground">Breach of contract</h2>
            <p className="text-xs leading-relaxed text-muted-foreground">
              Pay or RTB confirmed as due but not paid over. Charge = 10% of amount owing. Clears only at a £0 balance. Notices are stored, never emailed automatically.
            </p>
          </header>
          <ul className="flex flex-col divide-y divide-border">
            {breachPeople.map((person) => {
              const b = breaches.get(person.barberId)
              const open = b ? b.ledger.breaches.filter((x: { cleared: boolean }) => !x.cleared).length : 0
              return (
                <li key={person.barberId} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                  <span className="flex flex-col">
                    <span className="text-sm font-medium text-foreground">{person.name}</span>
                    <span className="text-xs text-muted-foreground">
                      {b && b.breaches.length
                        ? `${open} open of ${b.breaches.length} · outstanding ${fmtPence(b.ledger.outstandingPence)}${b.ledger.creditPence ? ` · credit ${fmtPence(b.ledger.creditPence)}` : ""}`
                        : "No breaches"}
                    </span>
                  </span>
                  <Link href={`/people/${person.barberId}#breach`} className="text-sm font-medium text-foreground underline-offset-4 hover:underline">
                    {canBreach ? "Place in breach / view" : "View"}
                  </Link>
                </li>
              )
            })}
          </ul>
        </section>
      </div>
    </AppShell>
  )
}

/** Owner-only: one request button per person with individual confirmations outstanding. */
async function RequestPanel({ timelines }: { timelines: PersonPayTimeline[] }) {
  const people = timelines
    .filter((t) => t.person.scope.kind !== "excluded")
    .map((t) => ({ t, weeks: requestWeeks(t.weeks) }))
    .filter((p) => p.weeks.length > 0)
    .sort((a, b) => a.t.person.name.localeCompare(b.t.person.name))
  const ids = people.map((p) => p.t.person.barberId)
  const [history, logins] = await Promise.all([
    requestHistoryFor(ids),
    Promise.all(ids.map((id) => loginPersonFor(id))),
  ])
  return (
    <section aria-labelledby="req-h" className="rounded-lg border border-border bg-card">
      <header className="flex flex-col gap-1 border-b border-border px-4 py-3">
        <h2 id="req-h" className="text-base font-semibold text-foreground">Individual confirmations outstanding</h2>
        <p className="text-xs leading-relaxed text-muted-foreground">
          Owners only. Sends one email to that person&apos;s own login address listing their outstanding weeks. It never
          confirms anything for them.
        </p>
      </header>
      {people.length === 0 ? (
        <p className="px-4 py-3 text-sm text-muted-foreground">Nobody has individual confirmations outstanding.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {people.map((p, i) => {
            const email = logins[i]?.loginEmail ?? null
            return (
              <li key={p.t.person.barberId} className="flex flex-col gap-3 px-4 py-3 md:flex-row md:items-start md:justify-between">
                <div className="flex min-w-0 flex-col gap-1">
                  <Link href={`/people/${p.t.person.barberId}#pay-timeline`} className="text-sm font-medium text-foreground hover:underline">
                    {p.t.person.name}
                  </Link>
                  <span className="text-xs leading-relaxed text-muted-foreground">
                    {p.weeks.length} {p.weeks.length === 1 ? "week" : "weeks"} outstanding: {p.weeks.join(", ")}
                  </span>
                </div>
                <PayConfirmRequestButton
                  personId={p.t.person.barberId}
                  personName={p.t.person.name}
                  outstanding={p.weeks.length}
                  maskedRecipient={email ? maskEmail(email) : null}
                  history={history.get(p.t.person.barberId) ?? []}
                />
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

function SideCell({ s }: { s: SideState }) {
  if (s.state === "confirmed")
    return (
      <span className="flex flex-col">
        <span className="text-foreground">Confirmed · {day(s.at)}</span>
        <span className="text-xs text-muted-foreground">{s.byName}</span>
      </span>
    )
  if (s.state === "disputed") return <span className="font-medium text-destructive">Disputed · {day(s.at)}</span>
  if (s.state === "not-due") return <span className="text-muted-foreground">Not due</span>
  return <span className="font-medium text-destructive">Outstanding</span>
}

/** Both confirmations side by side, per person per week. */
function DualTable({ timelines, halfOnly }: { timelines: PersonPayTimeline[]; halfOnly: boolean }) {
  const rows = timelines
    .filter((t) => t.person.scope.kind !== "excluded")
    .flatMap((t) => t.weeks.map((w) => ({ t, w })))
    .filter(({ w }) => w.dual !== "not-due" && (!halfOnly || isHalfConfirmed(w.dual)))
    .sort((a, b) => a.t.person.name.localeCompare(b.t.person.name) || b.w.weekEnding.localeCompare(a.w.weekEnding))
  return (
    <section aria-labelledby="dual-h" className="rounded-lg border border-border bg-card">
      <header className="flex flex-col gap-1 border-b border-border px-4 py-3">
        <h2 id="dual-h" className="text-base font-semibold text-foreground">Dual pay confirmation by week</h2>
        <p className="text-xs leading-relaxed text-muted-foreground">
          Individual = the person confirms they were paid correctly. Manager = the manager in force confirms payment was made.
          Cash receipts are separate and never count as the individual&apos;s confirmation.
        </p>
      </header>
      {rows.length === 0 ? (
        <p className="px-4 py-3 text-sm text-muted-foreground">{halfOnly ? "No half-confirmed weeks." : "No pay weeks due."}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-left text-sm">
            <caption className="sr-only">Individual and manager pay confirmations per week</caption>
            <thead className="text-xs text-muted-foreground">
              <tr className="border-b border-border">
                <th scope="col" className="px-4 py-2 font-medium">Person</th>
                <th scope="col" className="px-2 py-2 font-medium">Week ending</th>
                <th scope="col" className="px-2 py-2 font-medium">Individual</th>
                <th scope="col" className="px-2 py-2 font-medium">Manager</th>
                <th scope="col" className="px-4 py-2 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.map(({ t, w }) => (
                <tr key={`${t.person.barberId}:${w.weekEnding}`} className="align-top">
                  <td className="px-4 py-2">
                    <Link href={`/people/${t.person.barberId}#pay-timeline`} className="text-foreground hover:underline">
                      {t.person.name}
                    </Link>
                  </td>
                  <td className="px-2 py-2 font-mono tabular-nums">{w.weekEnding}</td>
                  <td className="px-2 py-2"><SideCell s={w.individual} /></td>
                  <td className="px-2 py-2"><SideCell s={w.manager} /></td>
                  <td className={`px-4 py-2 text-xs font-medium ${isHalfConfirmed(w.dual) || w.dual === "disputed" ? "text-destructive" : "text-muted-foreground"}`}>
                    {DUAL_LABEL[w.dual]}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

function Group({ category, items }: { category: OversightCategory; items: OversightItem[] }) {
  const id = `cat-${category.replace(/\s+/g, "-").toLowerCase()}`
  return (
    <section aria-labelledby={id} className="rounded-lg border border-border bg-card">
      <header className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
        <h2 id={id} className="text-base font-semibold text-foreground">{category}</h2>
        <span className="font-mono text-sm tabular-nums text-muted-foreground">{items.length}</span>
      </header>
      <ul className="flex flex-col divide-y divide-border">
        {items.map((i) => (
          <li key={i.key}>
            <Link
              href={i.href}
              className="flex flex-col gap-1 px-4 py-3 hover:bg-muted focus-visible:bg-muted focus-visible:outline-none sm:flex-row sm:items-center sm:justify-between"
            >
              <span className="flex min-w-0 flex-col">
                <span className="text-sm font-medium text-foreground">{i.title}</span>
                <span className="text-xs leading-relaxed text-muted-foreground">{i.detail}</span>
              </span>
              <span className="shrink-0 text-xs text-muted-foreground">Awaiting {i.awaiting}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}
