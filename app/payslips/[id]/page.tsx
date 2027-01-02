import Link from "next/link"
import { requireUser } from "@/lib/access"
import { AppShell } from "@/components/app-shell"
import { PageHeader } from "@/components/ui-bits"
import { Card } from "@/components/ui/card"
import { AccessNotice } from "@/components/access-notice"
import { deductionsOf, payslipPeriod } from "@/components/payslips-card"
import { DeletePayslipForm, PayslipForm } from "@/components/payslip-form"
import { PayslipSchemaBanner } from "@/components/payslip-notices"
import { canManagePayslips, isHrUser } from "@/lib/access-rules"
import { isCeoEmail } from "@/lib/access-types"
import { getMatchablePeople, getPayslipDetail } from "@/lib/payslips"
import { confirmWriteBlock, payslipSchemaReady, payslipWriteBlock } from "@/lib/payslip-schema"
import { getConfirmStatus, getManagerConfirmView } from "@/lib/payslip-confirm"
import { periodLabel } from "@/lib/payslip-confirm-shared"
import { PayslipConfirmationPanel } from "@/components/payslip-confirmation-panel"
import { PayslipExceptionForm } from "@/components/hr/payslip-exception-form"
import { hrWriteBlock } from "@/lib/hr-exception-breach"
import { canRecordException } from "@/lib/confirmation-exception-shared"
import { fmtDay, fmtMoney } from "@/lib/pay-shared"
import { ArrowLeft, FileDown } from "lucide-react"
import { PayQueryPanel } from "@/components/pay/pay-query-panel"
import { loadPayQueriesFor, payQueryWriteBlock } from "@/lib/pay-query"
import { querySidesFor, type PayQueryTarget } from "@/lib/pay-query-shared"
import type { PayslipConfirmStatus } from "@/lib/payslip-confirm-shared"

function managerIdOf(status: PayslipConfirmStatus | null): string | null {
  const m = status?.manager
  if (!m) return null
  if (m.state === "pending") return m.confirmerUserId
  if (m.state === "confirmed") return m.byUserId
  return null
}

export const dynamic = "force-dynamic"

const money = (n: number | null) => (n == null ? "—" : fmtMoney(n))
const num = (n: number | null) => (n == null ? "—" : n.toFixed(2))
const pence = (n: number) => Math.round(n * 100)

export default async function PayslipDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser()
  const { id } = await params
  const payslipId = Number(id)
  // Missing and not-permitted look identical, so a payslip's existence never leaks.
  const validId = Number.isInteger(payslipId) && payslipId > 0
  const detail = validId ? await getPayslipDetail(user, payslipId) : null
  if (!detail) {
    // A manager-side confirmer sees only the figures needed to confirm, never the full payslip or PDF.
    const managerView = validId ? await getManagerConfirmView(user.id, payslipId) : null
    if (managerView) {
      const locked = await confirmWriteBlock()
      const mgrTarget: PayQueryTarget = {
        kind: "payslip",
        barberId: managerView.barberId,
        payslipId: managerView.payslipId,
        periodLabel: periodLabel(managerView.taxYear, managerView.taxWeek),
      }
      return (
        <AppShell user={user}>
          <PageHeader
            meta={`Payslip confirmation · ${managerView.personName}`}
            title={periodLabel(managerView.taxYear, managerView.taxWeek)}
            subtitle={managerView.payDate ? `Paid ${fmtDay(managerView.payDate)}` : undefined}
          />
          <div className="flex flex-col gap-6 px-5 py-6 md:px-8">
            <Card className="flex flex-col gap-3 p-5">
              <p className="text-sm leading-relaxed text-muted-foreground">
                You&apos;re confirming this payment as {managerView.personName}&apos;s manager. You see the payment summary
                only — the full payslip and PDF stay private to them and HR.
              </p>
              <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
                {(
                  [
                    ["Hours paid", num(managerView.hours)],
                    ["Gross pay", fmtMoney(managerView.grossPay)],
                    ["Net pay", fmtMoney(managerView.netPay)],
                    ["Pay method", managerView.payMethod ?? "—"],
                  ] as [string, string][]
                ).map(([k, v]) => (
                  <div key={k} className="flex items-baseline justify-between gap-3 border-b border-border py-1.5">
                    <dt className="text-muted-foreground">{k}</dt>
                    <dd className="text-right font-medium tabular-nums">{v}</dd>
                  </div>
                ))}
              </dl>
            </Card>
            <PayslipConfirmationPanel
              payslipId={managerView.payslipId}
              status={managerView.status}
              viewerId={user.id}
              isHr={false}
              locked={locked}
            />
            <PayQueryPanel
              target={mgrTarget}
              queries={await loadPayQueriesFor(mgrTarget)}
              sides={querySidesFor(
                { userId: user.id, isCeo: isCeoEmail(user.email ?? ""), isHr: isHrUser(user) },
                { personUserId: null, managerUserId: managerIdOf(managerView.status) },
                "payslip",
              )}
              isHr={false}
              viewerId={user.id}
              locked={await payQueryWriteBlock()}
            />
          </div>
        </AppShell>
      )
    }
    return (
      <AccessNotice
        user={user}
        meta="Payslips"
        title="Payslip not available"
        reason="This payslip doesn't exist or isn't yours to view. Payslips are visible only to the person they belong to and to HR."
        backHref="/team"
        backLabel="Back to My development"
      />
    )
  }

  const { payslip: p, owner } = detail
  const isHr = canManagePayslips(user)
  const [people, ready, writeBlock] = isHr
    ? await Promise.all([getMatchablePeople(user), payslipSchemaReady(), payslipWriteBlock()])
    : [[], true, null]
  const [confirmStatus, confirmLocked] = await Promise.all([
    getConfirmStatus({ id: p.id, barberId: p.barberId }),
    confirmWriteBlock(),
  ])
  const slipTarget: PayQueryTarget = { kind: "payslip", barberId: p.barberId, payslipId: p.id, periodLabel: payslipPeriod(p) }
  const [slipQueries, queryLock] = await Promise.all([loadPayQueriesFor(slipTarget), payQueryWriteBlock()])

  const lines: [string, string][] = [
    ["Tax year / week", payslipPeriod(p)],
    ["Pay date", fmtDay(p.payDate)],
    ["Hours", num(p.hours)],
    ["Basic hours", num(p.basicHours)],
    ["Rate", money(p.rate)],
    ["Gross pay", money(p.grossPay)],
    ["Income tax", money(p.tax)],
    ["National Insurance", money(p.employeeNi)],
    ["SSP", money(p.ssp)],
    ["SSP year to date", money(p.sspYtd)],
    ["Pension (employee)", money(p.pension)],
    ["Pension year to date", money(p.pensionYtd)],
    ["Total deductions", money(deductionsOf(p))],
    ["Net pay", money(p.netPay)],
    ["Pay method", p.payMethod ?? "—"],
    ["Source file", p.sourceFilename ?? "—"],
  ]
  const mismatch = p.totalDeductions != null && pence(p.grossPay) - pence(p.totalDeductions) !== pence(p.netPay)

  return (
    <AppShell user={user}>
      <PageHeader meta={`Payslips · ${owner.name}`} title={payslipPeriod(p)} subtitle={`Paid ${fmtDay(p.payDate)}`} />
      <div className="flex flex-col gap-6 px-5 py-6 md:px-8">
        <Link
          href={isHr ? `/admin/payslips?person=${p.barberId}` : "/team#payslips"}
          className="inline-flex w-fit items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden /> {isHr ? `All payslips for ${owner.name}` : "Back to My development"}
        </Link>

        <Card className="flex flex-col gap-4 p-5">
          {mismatch && (
            <p role="status" className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
              Gross minus deductions doesn&apos;t equal net on this payslip. Check it against the PDF.
            </p>
          )}
          <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
            {lines.map(([k, v]) => (
              <div key={k} className="flex items-baseline justify-between gap-3 border-b border-border py-1.5">
                <dt className="text-muted-foreground">{k}</dt>
                <dd className="text-right font-medium tabular-nums">{v}</dd>
              </div>
            ))}
          </dl>
          {p.hasPdf ? (
            <div className="flex flex-col gap-2 sm:flex-row">
              <a
                href={`/api/payslips/${p.id}`}
                target="_blank"
                rel="noopener"
                className="inline-flex h-9 items-center justify-center gap-2 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90"
              >
                <FileDown className="h-4 w-4" aria-hidden /> View PDF
              </a>
              <a
                href={`/api/payslips/${p.id}?download=1`}
                className="inline-flex h-9 items-center justify-center gap-2 rounded-md border border-input px-4 text-sm font-medium hover:bg-muted"
              >
                Download PDF
              </a>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">No PDF attached to this payslip.</p>
          )}
          <p className="text-xs text-muted-foreground">
            Added {p.createdByName ? `by ${p.createdByName} ` : ""}
            {p.source === "import" && p.importBatchId ? `in import #${p.importBatchId}` : ""}
            {p.updatedByName ? ` · last edited by ${p.updatedByName}` : ""}
          </p>
        </Card>

        <PayslipConfirmationPanel
          payslipId={p.id}
          status={confirmStatus}
          viewerId={user.id}
          isHr={isHr}
          locked={confirmLocked}
        />

        <PayQueryPanel
          target={slipTarget}
          queries={slipQueries}
          sides={querySidesFor(
            { userId: user.id, isCeo: isCeoEmail(user.email ?? ""), isHr: isHrUser(user) },
            { personUserId: owner.userId, managerUserId: managerIdOf(confirmStatus) },
            "payslip",
          )}
          isHr={isHrUser(user)}
          viewerId={user.id}
          locked={queryLock}
        />

        {canRecordException(user) &&
          confirmStatus &&
          confirmStatus.individual.state !== "confirmed" &&
          confirmStatus.individual.state !== "exception" && (
            <PayslipExceptionForm payslipId={p.id} writeBlock={await hrWriteBlock()} />
          )}

        {isHr && (
          <>
            <PayslipSchemaBanner ready={ready} writeBlock={writeBlock} />
            <Card className="flex flex-col gap-4 p-5">
              <h2 className="text-base font-semibold">Edit payslip</h2>
              <PayslipForm
                people={people.map((x) => ({ id: x.id, name: x.name, site: x.site, active: x.active }))}
                payslip={p}
                locked={writeBlock}
              />
            </Card>
            <Card className="flex flex-col gap-3 p-5">
              <h2 className="text-base font-semibold">Delete payslip</h2>
              <p className="text-sm leading-relaxed text-muted-foreground">
                Deleting hides it from everyone and frees the week for a corrected one. The record and who deleted it
                stay in the audit log.
              </p>
              <DeletePayslipForm id={p.id} locked={writeBlock} />
            </Card>
          </>
        )}
      </div>
    </AppShell>
  )
}
