import { History } from "lucide-react"
import { Card } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { fmtDay, fmtMoney } from "@/lib/pay-shared"
import { SUMMARY_DISPLAY_LABEL, SUMMARY_DISPLAY_LONG, periodLabel } from "@/lib/payroll-summary-import-shared"
import type { SummaryPeriodRow } from "@/lib/payroll-summary"

/**
 * Historical pay periods derived from the accountant's payroll summary. Shown
 * apart from payslips, dashed and badged, with no PDF: these are not payslips.
 */
export function PayrollSummaryHistory({ periods }: { periods: SummaryPeriodRow[] }) {
  if (!periods.length) return null
  return (
    <Card id="payroll-summary" className="flex scroll-mt-24 flex-col gap-4 border-dashed bg-muted/40 p-5">
      <div className="flex flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-base font-semibold text-foreground">Historical pay (payroll summary)</h2>
          <Badge variant="outline" className="gap-1">
            <History className="size-3" aria-hidden />
            {SUMMARY_DISPLAY_LONG}
          </Badge>
        </div>
        <p className="text-xs leading-relaxed text-muted-foreground">
          Taken from the accountant&apos;s payroll summary, not from original payslips. No payslip PDF exists for these
          periods. Historical only: not chased, not confirmed, not used for NMW or compliance checks.
        </p>
      </div>
      <div className="-mx-5 overflow-x-auto px-5">
        <table className="w-full min-w-[680px] text-sm">
          <caption className="sr-only">Payroll-summary-derived pay periods, newest first</caption>
          <thead>
            <tr className="border-b border-border text-left text-xs text-muted-foreground">
              <th className="py-2 pr-3 font-medium">Period</th>
              <th className="py-2 pr-3 font-medium">Paid</th>
              <th className="py-2 pr-3 text-right font-medium">Gross</th>
              <th className="py-2 pr-3 text-right font-medium">Income tax</th>
              <th className="py-2 pr-3 text-right font-medium">Employee NIC</th>
              <th className="py-2 pr-3 text-right font-medium">Employer NIC</th>
              <th className="py-2 pr-3 text-right font-medium">Net</th>
              <th className="py-2 font-medium">Source</th>
            </tr>
          </thead>
          <tbody>
            {periods.map((p) => (
              <tr key={p.id} className="border-b border-border last:border-0">
                <td className="py-2.5 pr-3 font-medium text-foreground">{periodLabel(p)}</td>
                <td className="py-2.5 pr-3 text-muted-foreground">{fmtDay(p.payDate)}</td>
                <td className="py-2.5 pr-3 text-right tabular-nums text-foreground">{fmtMoney(p.grossPay)}</td>
                <td className="py-2.5 pr-3 text-right tabular-nums text-muted-foreground">{fmtMoney(p.incomeTax)}</td>
                <td className="py-2.5 pr-3 text-right tabular-nums text-muted-foreground">{fmtMoney(p.employeeNic)}</td>
                <td className="py-2.5 pr-3 text-right tabular-nums text-muted-foreground">{fmtMoney(p.employerNic)}</td>
                <td className="py-2.5 pr-3 text-right font-semibold tabular-nums text-foreground">{fmtMoney(p.netPay)}</td>
                <td className="py-2.5">
                  <Badge variant="secondary">{SUMMARY_DISPLAY_LABEL}</Badge>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  )
}
