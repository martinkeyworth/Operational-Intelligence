import Link from "next/link"
import { FileText, Lock, Plus, Search } from "lucide-react"
import { Card } from "@/components/ui/card"
import { buttonVariants } from "@/components/ui/button"
import { fmtDay, fmtMoney } from "@/lib/pay-shared"
import type { PayslipRow } from "@/lib/payslips"
import type { PayslipConfirmStatus } from "@/lib/payslip-confirm-shared"
import { PayslipConfirmBadges } from "@/components/payslip-confirm-badges"

export function payslipPeriod(p: Pick<PayslipRow, "taxYear" | "taxWeek">): string {
  return p.taxYear && p.taxWeek != null ? `${p.taxYear} · week ${p.taxWeek}` : "Week not recorded"
}

export function deductionsOf(p: PayslipRow): number {
  if (p.totalDeductions != null) return p.totalDeductions
  return (p.tax ?? 0) + (p.employeeNi ?? 0) + (p.pension ?? 0)
}

/**
 * The Payslips section of a person's record (My development and HR's view of
 * them). Callers only get `payslips` from getPayslipsFor, which returns null
 * for anyone who isn't the person or HR — so this never renders for others.
 */
export function PayslipsCard({
  barberId,
  payslips,
  isHr,
  isSelf,
  confirmations,
}: {
  barberId: number
  payslips: PayslipRow[]
  isHr: boolean
  isSelf: boolean
  confirmations?: Record<number, PayslipConfirmStatus>
}) {
  return (
    <Card id="payslips" className="flex scroll-mt-24 flex-col gap-4 p-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex flex-col gap-1">
          <h2 className="text-base font-semibold text-foreground">Payslips</h2>
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Lock className="size-3.5" aria-hidden />
            {isSelf
              ? "Private to you and HR. Your site manager sees your rota, not your pay."
              : "Private to this person and HR (Martin, Cosmin and Luke)."}
          </p>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          {payslips.length > 0 && (
            <Link
              href={isHr ? `/admin/payslips?person=${barberId}` : "/payslips"}
              className={buttonVariants({ variant: "outline", size: "sm", className: "w-full sm:w-auto" })}
            >
              <Search className="size-4" aria-hidden />
              Search
            </Link>
          )}
          {isHr && (
            <Link
              href={`/admin/payslips?person=${barberId}#add`}
              className={buttonVariants({ size: "sm", className: "w-full sm:w-auto" })}
            >
              <Plus className="size-4" aria-hidden />
              Add payslip
            </Link>
          )}
        </div>
      </div>

      {payslips.length === 0 ? (
        <div className="flex flex-col items-start gap-1 rounded-md border border-dashed border-border p-4">
          <p className="text-sm font-medium text-foreground">No payslips yet</p>
          <p className="text-sm leading-relaxed text-muted-foreground">
            {isSelf
              ? "When HR adds a payslip it appears here, with the PDF to view or download."
              : "HR can add payslips one at a time or import a batch from Admin › Payslips."}
          </p>
        </div>
      ) : (
        <PayslipTable payslips={payslips} confirmations={confirmations} />
      )}
    </Card>
  )
}

export function PayslipTable({
  payslips,
  showEmployee,
  confirmations,
}: {
  payslips: (PayslipRow & { employee?: string })[]
  showEmployee?: boolean
  confirmations?: Record<number, PayslipConfirmStatus>
}) {
  return (
    <div className="-mx-5 overflow-x-auto px-5">
      <table className="w-full min-w-[640px] text-sm">
        <caption className="sr-only">Payslips, newest first</caption>
        <thead>
          <tr className="border-b border-border text-left text-xs text-muted-foreground">
            {showEmployee && <th className="py-2 pr-3 font-medium">Employee</th>}
            <th className="py-2 pr-3 font-medium">Tax week</th>
            <th className="py-2 pr-3 font-medium">Paid</th>
            <th className="py-2 pr-3 text-right font-medium">Hours</th>
            <th className="py-2 pr-3 text-right font-medium">Gross</th>
            <th className="py-2 pr-3 text-right font-medium">Deductions</th>
            <th className="py-2 pr-3 text-right font-medium">Net</th>
            {confirmations && <th className="py-2 pr-3 font-medium">Confirmed</th>}
            <th className="py-2 font-medium">
              <span className="sr-only">PDF</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {payslips.map((p) => (
            <tr key={p.id} className="border-b border-border last:border-0">
              {showEmployee && <td className="py-2.5 pr-3 text-foreground">{p.employee}</td>}
              <td className="py-2.5 pr-3">
                <Link href={`/payslips/${p.id}`} className="font-medium text-foreground underline-offset-4 hover:underline">
                  {payslipPeriod(p)}
                </Link>
              </td>
              <td className="py-2.5 pr-3 text-muted-foreground">{fmtDay(p.payDate)}</td>
              <td className="py-2.5 pr-3 text-right tabular-nums text-foreground">{p.hours ?? "—"}</td>
              <td className="py-2.5 pr-3 text-right tabular-nums text-foreground">{fmtMoney(p.grossPay)}</td>
              <td className="py-2.5 pr-3 text-right tabular-nums text-muted-foreground">{fmtMoney(deductionsOf(p))}</td>
              <td className="py-2.5 pr-3 text-right font-semibold tabular-nums text-foreground">{fmtMoney(p.netPay)}</td>
              {confirmations && (
                <td className="py-2.5 pr-3">
                  <PayslipConfirmBadges status={confirmations[p.id]} />
                </td>
              )}
              <td className="py-2.5 text-right">
                {p.hasPdf ? (
                  <a
                    href={`/api/payslips/${p.id}`}
                    target="_blank"
                    rel="noopener"
                    className="inline-flex items-center gap-1 text-primary underline-offset-4 hover:underline"
                  >
                    <FileText className="size-4" aria-hidden />
                    PDF<span className="sr-only">{` for ${payslipPeriod(p)}`}</span>
                  </a>
                ) : (
                  <span className="text-xs text-muted-foreground">No PDF</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
