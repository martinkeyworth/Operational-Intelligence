import Link from "next/link"
import { requireAdmin } from "@/lib/access"
import { canManagePayslips } from "@/lib/access-rules"
import { PageHeader } from "@/components/ui-bits"
import { Card } from "@/components/ui/card"
import { PayslipImporter } from "@/components/payslip-importer"
import { PayslipSchemaBanner, HrOnlyNotice } from "@/components/payslip-notices"
import { getRecentImportBatches } from "@/lib/payslips"
import { payslipSchemaReady, payslipWriteBlock } from "@/lib/payslip-schema"
import { getSiteOptions } from "@/lib/data"
import { ArrowLeft } from "lucide-react"

export const dynamic = "force-dynamic"

function fmtWhen(iso: string) {
  return new Date(iso).toLocaleString("en-GB", { timeZone: "Europe/London", dateStyle: "medium", timeStyle: "short" })
}

export default async function PayslipImportPage() {
  const user = await requireAdmin()
  if (!canManagePayslips(user)) return <HrOnlyNotice />

  const [sites, ready, writeBlock, batches] = await Promise.all([
    getSiteOptions(),
    payslipSchemaReady(),
    payslipWriteBlock(),
    getRecentImportBatches(user),
  ])

  return (
    <>
      <PageHeader
        meta="Admin · HR · Payslips"
        title="Bulk import payslips"
        subtitle="Upload the JSON file and its PDFs together. Nothing is saved until you check the preview and confirm."
      />
      <div className="flex flex-col gap-6 px-5 py-6 md:px-8">
        <Link
          href="/admin/payslips"
          className="inline-flex w-fit items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden /> Back to Payslips
        </Link>
        <p className="text-sm text-muted-foreground">
          Importing the accountant&apos;s payroll summary (LTZ Barbers Ltd Employee Pay Details) instead?{" "}
          <Link href="/admin/payslips/import-summary" className="font-medium text-primary underline-offset-4 hover:underline">
            Use the payroll-summary import
          </Link>
          . It stores historical summary periods, not payslips.
        </p>
        <PayslipSchemaBanner ready={ready} writeBlock={writeBlock} />
        <PayslipImporter sites={sites} writeBlock={writeBlock} />

        {batches.length > 0 && (
          <Card className="flex flex-col gap-3 p-5">
            <h2 className="text-base font-semibold">Recent imports</h2>
            <ul className="flex flex-col divide-y divide-border">
              {batches.map((b) => (
                <li key={b.id} className="flex flex-col gap-1 py-3 text-sm sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex flex-col">
                    <span className="font-medium">
                      #{b.id} · {b.fileName}
                    </span>
                    <span className="text-muted-foreground">
                      {b.createdByName} · {fmtWhen(b.createdAt)} · {b.status}
                    </span>
                  </div>
                  <span className="tabular-nums text-muted-foreground">
                    {b.createdCount} created · {b.duplicateCount} duplicate · {b.errorCount} error
                    {b.headerCount != null ? ` · file said ${b.headerCount}` : ""}
                  </span>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>
    </>
  )
}
