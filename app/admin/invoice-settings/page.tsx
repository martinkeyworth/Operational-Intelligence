import { requirePayAdmin } from "@/lib/access"
import { PageHeader } from "@/components/ui-bits"
import { IssuerSettingsForm } from "@/components/hr/invoice-panel"
import { hrWriteBlock } from "@/lib/hr-exception-breach"
import { loadIssuer, terminationInvoiceSchemaReady } from "@/lib/termination-invoices"
import { EMPTY_ISSUER, INVOICE_NO_SEND, issuerGaps } from "@/lib/termination-invoice-shared"

export const dynamic = "force-dynamic"
export const metadata = { title: "Invoice settings · HR" }

export default async function InvoiceSettingsPage() {
  await requirePayAdmin()
  const ready = await terminationInvoiceSchemaReady()
  const settings = ready ? await loadIssuer() : EMPTY_ISSUER
  const writeBlock = ready ? await hrWriteBlock() : "The invoice tables have not been created yet."
  const gaps = issuerGaps(settings)
  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Invoice settings"
        subtitle="Company and bank details printed on termination invoices. HR only. Every change is audit-logged."
      />
      <p className="text-sm text-muted-foreground">{INVOICE_NO_SEND}</p>
      {gaps.length > 0 && (
        <div role="status" className="flex flex-col gap-1 rounded-lg border border-destructive/40 bg-destructive/5 p-4">
          <p className="text-sm font-semibold text-destructive">Still to complete</p>
          <ul className="flex flex-col gap-0.5 text-sm text-foreground">
            {gaps.map((g) => <li key={g}>{g}</li>)}
          </ul>
        </div>
      )}
      {settings.updatedByName && <p className="text-xs text-muted-foreground">Last updated by {settings.updatedByName}{settings.updatedAt ? ` on ${settings.updatedAt.slice(0, 10)}` : ""}</p>}
      <IssuerSettingsForm settings={settings} writeBlock={writeBlock} />
    </div>
  )
}
