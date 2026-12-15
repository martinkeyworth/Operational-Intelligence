import { AccessNotice, NO_APPRENTICES_REASON } from "@/components/access-notice"
import { canManagePay, requireUser } from "@/lib/access"
import { AppShell } from "@/components/app-shell"
import { PageHeader } from "@/components/ui-bits"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { AddSspRateForm, ConfirmSicknessForm, RecordSicknessForm } from "@/components/sickness-forms"
import { getManageableApprentices } from "@/lib/rota"
import { resolveBarberForUser } from "@/lib/team"
import { londonToday } from "@/lib/pay-rates"
import { addDaysIso } from "@/lib/rota-shared"
import { fmtDay, fmtMoney } from "@/lib/pay-shared"
import { getSicknessRows, getSspRules } from "@/lib/ssp"
import { EVIDENCE_OPTIONS, SELF_CERT_MAX_DAYS, needsFitNote } from "@/lib/ssp-shared"

export const dynamic = "force-dynamic"

export default async function SicknessPage() {
  const user = await requireUser()
  const isHr = canManagePay(user)
  const [manageable, own, rules] = await Promise.all([
    getManageableApprentices(user),
    resolveBarberForUser({ id: user.id, name: user.name, email: user.email }),
    getSspRules(),
  ])
  const ownId = own?.isApprentice ? own.id : null
  const ids = [...new Set([...manageable.map((m) => m.barberId), ...(ownId ? [ownId] : [])])]
  if (!ids.length && !isHr) {
    return <AccessNotice user={user} meta="Sickness & SSP" title="No apprentices to show" reason={NO_APPRENTICES_REASON} />
  }

  const rows = await getSicknessRows(ids, addDaysIso(londonToday(), -365))
  const canManage = new Set(manageable.map((m) => m.barberId))
  const unconfirmed = rows.filter((r) => !r.confirmedAt && canManage.has(r.barberId)).length
  const evidenceLabel = (k: string) => EVIDENCE_OPTIONS.find((o) => o.key === k)?.label ?? k

  return (
    <AppShell user={user}>
      <PageHeader
        meta="Apprentices"
        title="Sickness and SSP"
        subtitle="Statutory Sick Pay only. Confirmed sick days are priced into wages automatically — wage figures can't be edited by hand."
      />

      <div className="flex flex-col gap-6">
        {manageable.length > 0 && (
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Record a sickness absence</CardTitle>
              <CardDescription>
                Recording it here also confirms it. Self-certification covers up to {SELF_CERT_MAX_DAYS} days; longer absences need a fit note.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <RecordSicknessForm people={manageable.map((m) => ({ barberId: m.barberId, name: m.name }))} />
            </CardContent>
          </Card>
        )}

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Absences in the last 12 months</CardTitle>
            <CardDescription>
              {rows.length} absence{rows.length === 1 ? "" : "s"} · {unconfirmed} awaiting confirmation. Unconfirmed days are unpaid until confirmed.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {rows.length === 0 ? (
              <p className="text-sm text-muted-foreground">No sickness recorded.</p>
            ) : (
              <ul className="flex flex-col divide-y divide-border">
                {rows.map((r) => {
                  const fitNoteMissing = needsFitNote(r.start, r.end, r.evidence)
                  return (
                    <li key={r.leaveRequestId} className="flex flex-col gap-3 py-4">
                      <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                        <div>
                          <p className="font-medium text-foreground">{r.name}</p>
                          <p className="text-sm text-muted-foreground">
                            {fmtDay(r.start)} to {fmtDay(r.end)} · {r.days} day{r.days === 1 ? "" : "s"} · {evidenceLabel(r.evidence)}
                            {r.fitNoteFrom && ` (${fmtDay(r.fitNoteFrom)}${r.fitNoteTo ? ` to ${fmtDay(r.fitNoteTo)}` : ""})`}
                          </p>
                          {r.reason && <p className="text-sm text-muted-foreground">{r.reason}</p>}
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <Badge variant={r.confirmedAt ? "secondary" : "outline"}>
                            {r.confirmedAt ? `Confirmed by ${r.confirmedByName ?? "manager"}` : "Not confirmed"}
                          </Badge>
                          {fitNoteMissing && <Badge variant="outline">Fit note needed</Badge>}
                        </div>
                      </div>
                      {canManage.has(r.barberId) && (
                        <ConfirmSicknessForm
                          leaveRequestId={r.leaveRequestId}
                          confirmed={!!r.confirmedAt}
                          initial={{ evidence: r.evidence, fitNoteFrom: r.fitNoteFrom, fitNoteTo: r.fitNoteTo }}
                        />
                      )}
                    </li>
                  )
                })}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">SSP rules</CardTitle>
            <CardDescription>
              The rule in force on the first sick day is used. Daily SSP = weekly SSP ÷ rostered days that week.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-6">
            {rules.length === 0 ? (
              <p className="text-sm text-destructive">No SSP rule is set — sick days can&apos;t be priced until HR adds one.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="text-xs text-muted-foreground">
                      <th scope="col" className="py-1.5 pr-3 font-medium">From</th>
                      <th scope="col" className="py-1.5 pr-3 font-medium">Weekly</th>
                      <th scope="col" className="py-1.5 pr-3 font-medium">AWE cap</th>
                      <th scope="col" className="py-1.5 pr-3 font-medium">Waiting days</th>
                      <th scope="col" className="py-1.5 pr-3 font-medium">LEL</th>
                      <th scope="col" className="py-1.5 pr-3 font-medium">Max</th>
                      <th scope="col" className="py-1.5 font-medium">Note</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {rules.map((r) => (
                      <tr key={r.id}>
                        <td className="py-1.5 pr-3 text-foreground">{fmtDay(r.effectiveFrom)}</td>
                        <td className="py-1.5 pr-3 font-mono text-foreground">{fmtMoney(r.weeklyRate)}</td>
                        <td className="py-1.5 pr-3 text-foreground">{r.awePercent}% of {r.aweWeeks}-week AWE</td>
                        <td className="py-1.5 pr-3 text-foreground">{r.waitingDays}</td>
                        <td className="py-1.5 pr-3 text-foreground">{r.lowerEarningsLimit == null ? "None" : fmtMoney(r.lowerEarningsLimit)}</td>
                        <td className="py-1.5 pr-3 text-foreground">{r.maxWeeks} weeks</td>
                        <td className="py-1.5 text-muted-foreground">{r.note ?? "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {isHr && <AddSspRateForm />}
          </CardContent>
        </Card>
      </div>
    </AppShell>
  )
}
