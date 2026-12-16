import { requireUser } from "@/lib/access"
import { AppShell } from "@/components/app-shell"
import { PageHeader } from "@/components/ui-bits"
import { Card } from "@/components/ui/card"
import { AccessNotice } from "@/components/access-notice"
import { PayslipTable } from "@/components/payslips-card"
import { canManagePayslips } from "@/lib/access-rules"
import { getOwnBarberIds, searchPayslips } from "@/lib/payslips"
import { getConfirmStatuses } from "@/lib/payslip-confirm"
import { redirect } from "next/navigation"

export const dynamic = "force-dynamic"

/** A person's own payslips, searchable. HR is sent to the admin screen, which covers everyone. */
export default async function MyPayslipsPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const user = await requireUser()
  const { q = "" } = await searchParams
  if (canManagePayslips(user)) redirect(q ? `/admin/payslips?q=${encodeURIComponent(q)}` : "/admin/payslips")

  const own = await getOwnBarberIds(user.id)
  if (!own.length) {
    return (
      <AccessNotice
        user={user}
        meta="My development"
        title="No payslips on your record"
        reason="Payslips are kept on each person's own staff record. Your login isn't linked to a staff record, so there's nothing to show. Ask HR if you think this is wrong."
        backHref="/team"
        backLabel="Back to My development"
      />
    )
  }

  const rows = await searchPayslips(user, q, 200)
  const statuses = await getConfirmStatuses(rows)
  const confirmations = statuses ? Object.fromEntries(statuses) : undefined

  return (
    <AppShell user={user}>
      <PageHeader
        meta="My development"
        title="My payslips"
        subtitle="Only you and HR can see these. Newest first."
      />
      <div className="flex flex-col gap-6 px-5 py-6 md:px-8">
        <Card className="flex flex-col gap-4 p-5">
          <form className="flex flex-col gap-3 sm:flex-row sm:items-end" role="search">
            <div className="flex flex-1 flex-col gap-1.5">
              <label htmlFor="my-payslip-q" className="text-sm font-medium">
                Search my payslips
              </label>
              <input
                id="my-payslip-q"
                name="q"
                defaultValue={q}
                placeholder="Tax year (2025-26), week (wk 12) or pay date (13/06/2025)"
                className="h-9 rounded-md border border-input bg-background px-3 text-sm"
              />
            </div>
            <button
              type="submit"
              className="h-9 rounded-md border border-input bg-background px-4 text-sm font-medium hover:bg-muted"
            >
              Search
            </button>
          </form>
          {rows.length ? (
            <PayslipTable payslips={rows} confirmations={confirmations} />
          ) : (
            <p className="rounded-md border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
              {q ? "No payslips match that search." : "No payslips have been added to your record yet."}
            </p>
          )}
        </Card>
      </div>
    </AppShell>
  )
}
