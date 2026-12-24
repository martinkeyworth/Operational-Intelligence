import { Badge } from "@/components/ui/badge"
import { bandLabel, fmtDay, fmtMoney } from "@/lib/pay-shared"
import { fmtMins, fmtShortDay } from "@/lib/rota-shared"
import { SSP_STATUS_LABEL } from "@/lib/ssp-shared"
import { WAGE_STATUS_LABEL, type WageStatus, type WageView } from "@/lib/wages-shared"

export function WageStatusBadge({ status }: { status: WageStatus }) {
  const variant =
    status === "paid" ? "secondary" : status === "overdue" || status === "unpriced" ? "destructive" : "outline"
  return (
    <Badge variant={variant} className="text-[10px]">
      {WAGE_STATUS_LABEL[status]}
    </Badge>
  )
}

/** Read-only breakdown of one week's wage: lines, minimum-wage check, payments, balance. */
export function WageSummary({ wage, showLines = true }: { wage: WageView; showLines?: boolean }) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <WageStatusBadge status={wage.status} />
          {wage.belowMinimum && (
            <Badge variant="destructive" className="text-[10px]">
              Below minimum wage
            </Badge>
          )}
          {!wage.hoursConfirmed && (
            <Badge variant="outline" className="text-[10px]">
              Hours reopened
            </Badge>
          )}
        </div>
        <span className="text-xs text-muted-foreground">Due {fmtDay(wage.dueDate)}</span>
      </div>

      <dl className="grid grid-cols-3 gap-3">
        <div className="flex flex-col gap-0.5">
          <dt className="text-xs text-muted-foreground">Gross wage</dt>
          <dd className="font-mono text-base font-semibold text-foreground">
            {wage.grossPay == null ? "—" : fmtMoney(wage.grossPay)}
          </dd>
        </div>
        <div className="flex flex-col gap-0.5">
          <dt className="text-xs text-muted-foreground">Paid</dt>
          <dd className="font-mono text-base font-semibold text-foreground">{fmtMoney(wage.paidTotal)}</dd>
        </div>
        <div className="flex flex-col gap-0.5">
          <dt className="text-xs text-muted-foreground">Balance</dt>
          <dd
            className={`font-mono text-base font-semibold ${
              wage.balance != null && wage.balance > 0.004 ? "text-destructive" : "text-foreground"
            }`}
          >
            {wage.balance == null ? "—" : fmtMoney(wage.balance)}
          </dd>
        </div>
      </dl>

      {wage.issues.length > 0 && (
        <ul className="flex flex-col gap-1 rounded-md bg-secondary px-3 py-2">
          {wage.issues.map((issue) => (
            <li key={issue} className="text-sm leading-relaxed text-secondary-foreground">
              {issue}
            </li>
          ))}
        </ul>
      )}

      {showLines && wage.lines.length > 0 && (
        <div className="table-scroll">
          {wage.payrollLocked && (
            <p className="mb-2 text-xs leading-relaxed text-muted-foreground">
              Figures locked to payroll{wage.payrollSource ? ` (${wage.payrollSource})` : ""}.
              {wage.calculatedGrossPay != null &&
                ` Hours-sheet calculation £${wage.calculatedGrossPay.toFixed(2)} superseded.`}
            </p>
          )}
          <table className="w-full text-left text-sm">
            <caption className="sr-only">Wage by day</caption>
            <thead>
              <tr className="text-xs text-muted-foreground">
                <th scope="col" className="py-1.5 pr-3 font-medium">Day</th>
                <th scope="col" className="py-1.5 pr-3 font-medium">Hours</th>
                <th scope="col" className="py-1.5 pr-3 font-medium">Rate</th>
                <th scope="col" className="py-1.5 pr-3 font-medium">Minimum</th>
                <th scope="col" className="py-1.5 text-right font-medium">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {wage.lines.map((l) => (
                <tr key={l.date}>
                  <td className="py-1.5 pr-3 text-foreground">
                    {fmtShortDay(l.date)}
                    {l.kind === "holiday" && <span className="text-muted-foreground"> · holiday</span>}
                    {l.kind === "payroll" && (
                      <span className="block text-xs text-muted-foreground">
                        Payroll adjustment{l.note ? ` · ${l.note}` : ""}
                      </span>
                    )}
                    {l.kind === "ssp" && (
                      <span className="block text-xs text-muted-foreground">
                        Sick ·{" "}
                        {SSP_STATUS_LABEL[(l.sspStatus ?? "ssp") as keyof typeof SSP_STATUS_LABEL] ?? l.sspStatus}
                      </span>
                    )}
                  </td>
                  <td className="py-1.5 pr-3 font-mono text-foreground">{fmtMins(l.paidMins)}</td>
                  <td className={`py-1.5 pr-3 font-mono ${l.below ? "text-destructive" : "text-foreground"}`}>
                    {l.hourlyRate == null ? "Not set" : fmtMoney(l.hourlyRate)}
                  </td>
                  <td className="py-1.5 pr-3 text-muted-foreground">
                    {l.minimumRate == null ? "—" : fmtMoney(l.minimumRate)}
                    {l.band ? ` (${bandLabel(l.band)})` : ""}
                    {l.bandReason && <span className="block text-xs">{l.bandReason}</span>}
                  </td>
                  <td className="py-1.5 text-right font-mono text-foreground">
                    {l.amount == null ? "—" : fmtMoney(l.amount)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {wage.payments.length > 0 && (
        <ul className="flex flex-col gap-1">
          {wage.payments.map((p) => (
            <li key={p.id} className="flex flex-wrap justify-between gap-x-3 text-xs text-muted-foreground">
              <span>
                {fmtDay(p.paidOn)} · {p.method === "bank" ? `Bank${p.bankReference ? ` (${p.bankReference})` : ""}` : "Cash"}
              </span>
              <span className="font-mono text-foreground">{fmtMoney(p.amount)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
