import Link from "next/link"
import { ArrowLeft } from "lucide-react"
import { requireAdmin } from "@/lib/access"
import { canManagePayslips } from "@/lib/access-rules"
import { PageHeader } from "@/components/ui-bits"
import { Card } from "@/components/ui/card"
import { HrOnlyNotice } from "@/components/payslip-notices"
import { PayrollSummaryImporter } from "@/components/payroll-summary-importer"
import { getRecentSummaryBatches, payrollSummaryWriteBlock } from "@/lib/payroll-summary"
import { SUMMARY_COLUMNS, SUMMARY_SOURCE_LABEL } from "@/lib/payroll-summary-import-shared"

export const dynamic = "force-dynamic"

export default async function PayrollSummaryImportPage() {
  const user = await requireAdmin()
  if (!canManagePayslips(user)) return <HrOnlyNotice />

  const [writeBlock, batches] = await Promise.all([payrollSummaryWriteBlock(), getRecentSummaryBatches(user)])

  return (
    <>
      <PageHeader
        meta="Admin · HR · Payslips"
        title="Import payroll summary"
        subtitle={`Accountant summary (${SUMMARY_SOURCE_LABEL}), one row per person per pay period. Stored as historical, payroll-summary-derived records — not payslips, never chased, never used for NMW or compliance checks.`}
      >
        <Link
          href="/admin/payslips/import"
          className="inline-flex h-9 items-center gap-2 rounded-md border border-input bg-background px-4 text-sm font-medium hover:bg-muted"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden /> TaxAssist payslip import
        </Link>
      </PageHeader>

      <div className="flex flex-col gap-6 px-5 py-6 md:px-8">
        <Card className="flex flex-col gap-2 p-5 text-sm leading-relaxed">
          <h2 className="text-base font-semibold text-foreground">CSV format</h2>
          <p className="text-muted-foreground">Exactly these columns, in any order:</p>
          <code className="overflow-x-auto rounded-md bg-muted px-3 py-2 font-mono text-xs text-foreground">
            {SUMMARY_COLUMNS.join(",")}
          </code>
          <ul className="flex list-disc flex-col gap-1 pl-5 text-muted-foreground">
            <li>tax_year 2020-21 to 2025-26; period_type weekly (1–53) or monthly (1–12).</li>
            <li>pay_date as YYYY-MM-DD or DD/MM/YYYY, inside the tax year.</li>
            <li>Amounts in pounds, 0 or more, at most two decimals (e.g. 161.25).</li>
            <li>Names are matched to existing people only. Nobody is ever created by this import.</li>
          </ul>
        </Card>

        <PayrollSummaryImporter writeBlock={writeBlock} />

        <Card className="flex flex-col gap-3 p-5">
          <h2 className="text-base font-semibold text-foreground">Recent payroll-summary batches</h2>
          {batches.length === 0 ? (
            <p className="text-sm text-muted-foreground">No batches yet.</p>
          ) : (
            <div className="-mx-5 overflow-x-auto px-5">
              <table className="w-full min-w-[720px] text-sm">
                <caption className="sr-only">Recent payroll-summary import batches</caption>
                <thead>
                  <tr className="border-b border-border text-left text-xs text-muted-foreground">
                    <th className="py-2 pr-3 font-medium">Batch</th>
                    <th className="py-2 pr-3 font-medium">File</th>
                    <th className="py-2 pr-3 font-medium">Imported</th>
                    <th className="py-2 pr-3 text-right font-medium">Created</th>
                    <th className="py-2 pr-3 text-right font-medium">Dup / unmatched / error</th>
                    <th className="py-2 pr-3 text-right font-medium">Gross</th>
                    <th className="py-2 text-right font-medium">Net</th>
                  </tr>
                </thead>
                <tbody>
                  {batches.map((b) => (
                    <tr key={b.id} className="border-b border-border last:border-0">
                      <td className="py-2 pr-3 tabular-nums text-foreground">{`#${b.id}`}</td>
                      <td className="py-2 pr-3 text-foreground">{b.sourceFilename}</td>
                      <td className="py-2 pr-3 text-muted-foreground">
                        {`${new Date(b.importedAt).toLocaleString("en-GB", { timeZone: "Europe/London", dateStyle: "medium", timeStyle: "short" })} · ${b.importedByName}`}
                      </td>
                      <td className="py-2 pr-3 text-right tabular-nums text-foreground">{b.createdCount}</td>
                      <td className="py-2 pr-3 text-right tabular-nums text-muted-foreground">
                        {`${b.duplicateCount} / ${b.unmatchedCount} / ${b.errorCount}`}
                      </td>
                      <td className="py-2 pr-3 text-right tabular-nums text-foreground">{`£${b.totals.gross}`}</td>
                      <td className="py-2 text-right tabular-nums text-foreground">{`£${b.totals.netPay}`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
    </>
  )
}
