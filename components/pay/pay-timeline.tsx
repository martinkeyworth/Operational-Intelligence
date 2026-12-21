import Link from "next/link"
import type { PersonPayTimeline } from "@/lib/pay-oversight"
import { DUAL_LABEL, isHalfConfirmed, payWeekStatusLabel, type SideState } from "@/lib/pay-oversight-shared"

const money = (n: number | null) => (n == null ? "—" : `£${n.toFixed(2)}`)
const day = (iso: string | null) =>
  iso ? new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Europe/London" }) : ""

function Side({ s }: { s: SideState }) {
  const tone =
    s.state === "confirmed" ? "text-foreground" : s.state === "not-due" ? "text-muted-foreground" : "font-medium text-destructive"
  const label =
    s.state === "confirmed"
      ? `${s.byName} · ${day(s.at)}`
      : s.state === "not-due"
        ? "Not due"
        : s.state === "disputed"
          ? `Disputed · ${day(s.at)}`
          : "Outstanding"
  return (
    <span className="flex flex-col">
      <span className={tone}>{s.state === "confirmed" ? `Confirmed · ${label}` : label}</span>
      {(s.state === "confirmed" || s.state === "disputed") && s.source && <span className="text-xs text-muted-foreground">{s.source}</span>}
    </span>
  )
}

/** HR-only weekly pay timeline (hours, gross, SSP, paid, both confirmations, payslip). */
export function PayTimeline({ t }: { t: PersonPayTimeline }) {
  const weeks = [...t.weeks].reverse()
  return (
    <section id="pay-timeline" aria-labelledby="pay-timeline-h" className="scroll-mt-24 rounded-lg border border-border bg-card">
      <header className="flex flex-col gap-1 border-b border-border px-4 py-3">
        <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Oversight · HR only</span>
        <h2 id="pay-timeline-h" className="text-base font-semibold text-foreground">
          Weekly pay timeline
        </h2>
        <p className="text-xs leading-relaxed text-muted-foreground">
          {t.person.scope.reason}. A week is only fully confirmed when the individual confirms they were paid correctly
          AND their manager confirms the payment was made. Cash receipts are a separate record and never count as the
          individual&apos;s weekly-pay confirmation. HR can see and chase, not confirm.
        </p>
        <p className="text-sm text-foreground">
          Payslips:{" "}
          {t.payslipCount > 0
            ? `${t.payslipCount} on file`
            : "none generated — no payslip has been uploaded or imported, and no hold reason is recorded."}
        </p>
      </header>
      {weeks.length === 0 ? (
        <p className="px-4 py-3 text-sm text-muted-foreground">No pay weeks recorded.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-sm">
            <caption className="sr-only">Weekly pay for {t.person.name}, newest first</caption>
            <thead className="text-xs text-muted-foreground">
              <tr className="border-b border-border">
                <th scope="col" className="px-4 py-2 font-medium">Week ending</th>
                <th scope="col" className="px-2 py-2 font-medium">Hours</th>
                <th scope="col" className="px-2 py-2 text-right font-medium">Gross</th>
                <th scope="col" className="px-2 py-2 text-right font-medium">SSP</th>
                <th scope="col" className="px-2 py-2 font-medium">Paid</th>
                <th scope="col" className="px-2 py-2 font-medium">Individual (paid correctly)</th>
                <th scope="col" className="px-2 py-2 font-medium">Manager (payment made)</th>
                <th scope="col" className="px-2 py-2 font-medium">Cash receipts (separate)</th>
                <th scope="col" className="px-4 py-2 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {weeks.map((w) => (
                <tr key={w.weekEnding} className="align-top">
                  <td className="px-4 py-2 font-mono tabular-nums">{w.weekEnding}</td>
                  <td className="px-2 py-2">
                    <span className="flex flex-col">
                      <span>{w.hoursLabel}</span>
                      <span className="text-xs text-muted-foreground">
                        {w.hoursState === "confirmed" ? `Confirmed by ${w.hoursConfirmedBy ?? "—"}` : w.hoursState.replace("-", " ")}
                      </span>
                    </span>
                  </td>
                  <td className="px-2 py-2 text-right font-mono tabular-nums">{money(w.gross)}</td>
                  <td className="px-2 py-2 text-right font-mono tabular-nums">{w.ssp ? money(w.ssp) : "—"}</td>
                  <td className="px-2 py-2">
                    {w.payments.length === 0 ? (
                      <span className="text-muted-foreground">—</span>
                    ) : (
                      <span className="flex flex-col">
                        {w.payments.map((p) => (
                          <span key={p.id} className="font-mono text-xs tabular-nums">
                            {money(p.amount)} {p.method} {day(p.paidOn)}
                          </span>
                        ))}
                      </span>
                    )}
                  </td>
                  <td className="px-2 py-2"><Side s={w.individual} /></td>
                  <td className="px-2 py-2"><Side s={w.manager} /></td>
                  <td className="px-2 py-2 text-xs text-muted-foreground">
                    {w.cashReceipt.state === "no-cash"
                      ? "—"
                      : w.cashReceipt.state === "disputed"
                        ? "Cash disputed"
                        : `${w.cashReceipt.confirmed}/${w.cashReceipt.total} received${w.cashReceipt.latestAt ? ` · ${day(w.cashReceipt.latestAt)}` : ""}`}
                  </td>
                  <td className="px-4 py-2">
                    <span className={`block text-xs font-medium ${isHalfConfirmed(w.dual) || w.dual === "disputed" ? "text-destructive" : "text-muted-foreground"}`}>
                      {DUAL_LABEL[w.dual]}
                    </span>
                    <Link
                      href={`/team/pay-confirm?barber=${t.person.barberId}&week=${w.weekEnding}`}
                      className="text-foreground underline-offset-2 hover:underline"
                    >
                      {payWeekStatusLabel(w)}
                    </Link>
                    {w.awaiting.length > 0 && (
                      <span className="block text-xs text-muted-foreground">
                        Awaiting {w.awaiting.map((a) => a.who).join(", ")}
                      </span>
                    )}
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
