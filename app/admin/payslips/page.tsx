import Link from "next/link"
import { requireAdmin } from "@/lib/access"
import { canManagePayslips } from "@/lib/access-rules"
import { PageHeader } from "@/components/ui-bits"
import { Card } from "@/components/ui/card"
import { PayslipTable } from "@/components/payslips-card"
import { PayslipForm } from "@/components/payslip-form"
import { PayslipSchemaBanner, HrOnlyNotice } from "@/components/payslip-notices"
import { getMatchablePeople, getPayslipsFor, searchPayslips } from "@/lib/payslips"
import { payslipSchemaReady, payslipWriteBlock } from "@/lib/payslip-schema"
import { Upload } from "lucide-react"
import { getConfirmStatuses, managerOptions } from "@/lib/payslip-confirm"
import { CONFIRM_FILTERS, matchesConfirmFilter, parseConfirmFilter } from "@/lib/payslip-confirm-shared"

export const dynamic = "force-dynamic"

export default async function AdminPayslipsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; person?: string; confirm?: string; manager?: string }>
}) {
  const user = await requireAdmin()
  if (!canManagePayslips(user)) return <HrOnlyNotice />

  const { q = "", person, confirm, manager } = await searchParams
  const confirmFilter = parseConfirmFilter(confirm)
  const personId = Number(person)
  const hasPerson = Number.isInteger(personId) && personId > 0

  const [people, ready, writeBlock] = await Promise.all([
    getMatchablePeople(user),
    payslipSchemaReady(),
    payslipWriteBlock(),
  ])
  const selected = hasPerson ? people.find((p) => p.id === personId) : undefined
  const allRows = selected
    ? ((await getPayslipsFor(user, selected.id)) ?? []).map((r) => ({ ...r, employee: selected.name }))
    : await searchPayslips(user, q, 100)
  const statuses = await getConfirmStatuses(allRows)
  const managers = statuses ? managerOptions(statuses.values()) : []
  const managerId = managers.some((m) => m.id === manager) ? manager : undefined
  const filtering = !!statuses && (confirmFilter !== "all" || !!managerId)
  const rows = filtering
    ? allRows.filter((r) => {
        const s = statuses!.get(r.id)
        return s ? matchesConfirmFilter(s, confirmFilter, managerId) : false
      })
    : allRows
  const confirmations = statuses ? Object.fromEntries(statuses) : undefined

  return (
    <>
      <PageHeader
        meta="Admin · HR"
        title="Payslips"
        subtitle="HR only. Each payslip is visible to the person it belongs to and to HR — never to site managers or other leaders."
      >
        <Link
          href="/admin/payslips/import"
          className="inline-flex h-9 items-center gap-2 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90"
        >
          <Upload className="h-4 w-4" aria-hidden /> Bulk import
        </Link>
        <Link
          href="/admin/payslips/import-summary"
          className="inline-flex h-9 items-center gap-2 rounded-md border border-input bg-background px-4 text-sm font-medium hover:bg-muted"
        >
          <Upload className="h-4 w-4" aria-hidden /> Import payroll summary
        </Link>
      </PageHeader>

      <div className="flex flex-col gap-6 px-5 py-6 md:px-8">
        <PayslipSchemaBanner ready={ready} writeBlock={writeBlock} />

        <Card className="flex flex-col gap-4 p-5">
          <form className="flex flex-col gap-3 sm:flex-row sm:items-end" role="search">
            <div className="flex flex-1 flex-col gap-1.5">
              <label htmlFor="payslip-q" className="text-sm font-medium">
                Search
              </label>
              <input
                id="payslip-q"
                name="q"
                defaultValue={selected ? "" : q}
                placeholder="Name, tax year (2025-26), week (wk 12) or pay date (13/06/2025)"
                className="h-9 rounded-md border border-input bg-background px-3 text-sm"
              />
            </div>
            <div className="flex flex-col gap-1.5 sm:w-64">
              <label htmlFor="payslip-person" className="text-sm font-medium">
                Or one person
              </label>
              <select
                id="payslip-person"
                name="person"
                defaultValue={selected ? String(selected.id) : ""}
                className="h-9 rounded-md border border-input bg-background px-2 text-sm"
              >
                <option value="">Everyone</option>
                {people.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                    {p.site ? ` · ${p.site}` : ""}
                    {p.active ? "" : " (inactive)"}
                  </option>
                ))}
              </select>
            </div>
            {statuses && (
              <>
                <div className="flex flex-col gap-1.5 sm:w-52">
                  <label htmlFor="payslip-confirm" className="text-sm font-medium">
                    Confirmation
                  </label>
                  <select
                    id="payslip-confirm"
                    name="confirm"
                    defaultValue={confirmFilter}
                    className="h-9 rounded-md border border-input bg-background px-2 text-sm"
                  >
                    {Object.entries(CONFIRM_FILTERS).map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex flex-col gap-1.5 sm:w-52">
                  <label htmlFor="payslip-manager" className="text-sm font-medium">
                    Manager
                  </label>
                  <select
                    id="payslip-manager"
                    name="manager"
                    defaultValue={managerId ?? ""}
                    className="h-9 rounded-md border border-input bg-background px-2 text-sm"
                  >
                    <option value="">Any manager</option>
                    {managers.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </div>
              </>
            )}
            <button
              type="submit"
              className="h-9 rounded-md border border-input bg-background px-4 text-sm font-medium hover:bg-muted"
            >
              Show
            </button>
          </form>

          <p className="text-sm text-muted-foreground" aria-live="polite">
            {rows.length} payslip{rows.length === 1 ? "" : "s"}
            {selected ? ` for ${selected.name}` : q ? ` matching “${q}”` : ", newest first"}
            {rows.length === 100 ? " (showing the first 100 — narrow the search)" : ""}
          </p>
          {rows.length ? (
            <PayslipTable payslips={rows} showEmployee={!selected} confirmations={confirmations} />
          ) : (
            <p className="rounded-md border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
              No payslips found.
            </p>
          )}
        </Card>

        <Card id="add" className="flex scroll-mt-24 flex-col gap-4 p-5">
          <div className="flex flex-col gap-1">
            <h2 className="text-base font-semibold">Add a payslip</h2>
            <p className="text-sm leading-relaxed text-muted-foreground">
              One payslip per person per tax year and week. Adding a week that already exists is refused — open it and edit
              it instead.
            </p>
          </div>
          <PayslipForm
            people={people.map((p) => ({ id: p.id, name: p.name, site: p.site, active: p.active }))}
            defaultBarberId={selected?.id}
            locked={writeBlock}
          />
        </Card>
      </div>
    </>
  )
}
