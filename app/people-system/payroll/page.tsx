import { redirect } from "next/navigation"
import { AccessNotice } from "@/components/access-notice"
import { Pill } from "@/components/automation/frame"
import { PeopleFrame, Panel, gbp, hrefWith, nameOf } from "@/components/people-system/frame"
import { getAccessUser } from "@/lib/access"
import { handleExportGet } from "@/lib/people/api-shared"
import { confirmationCompletion, confirmationState, requirementFor } from "@/lib/people/confirm-shared"
import { DEMO_PERIOD } from "@/lib/people/fixtures"
import { lockedRuleIds } from "@/lib/people/guards-shared"
import { taxAssistDraft, taxAssistSendBlock } from "@/lib/people/payroll-shared"
import { reconcileInstruction } from "@/lib/people/reconcile-shared"
import { canOpenExemplar, resolveContext } from "@/lib/people/server"

export const dynamic = "force-dynamic"

export default async function PayrollPage({ searchParams }: { searchParams: Promise<{ as?: string; asOf?: string }> }) {
  const user = await getAccessUser()
  if (!user) redirect("/sign-in")
  if (!canOpenExemplar(user)) {
    return <AccessNotice user={user} meta="People system" title="Payroll" reason="The Stage 10 people-system exemplar is HR only while it is in preview." />
  }
  const ctx = resolveContext(user, await searchParams)
  const path = "/people-system/payroll"
  const res = handleExportGet(ctx.data, ctx.viewer, DEMO_PERIOD.start, DEMO_PERIOD.end, DEMO_PERIOD.label)

  if (res.status !== 200) {
    return (
      <PeopleFrame user={user} persona={ctx.persona} path={path} asOf={ctx.asOf} title="Payroll instruction">
        <div role="status" className="rounded-md border border-border bg-card p-4 text-sm text-foreground">
          <span className="font-medium">{res.status}:</span> {"error" in res.body ? res.body.error : ""}
        </div>
      </PeopleFrame>
    )
  }

  const instr = res.body.instruction
  const recon = reconcileInstruction(instr, ctx.data.payslips, {})
  const draft = taxAssistDraft(instr)
  const sendBlock = taxAssistSendBlock(instr, { vercelEnv: process.env.VERCEL_ENV, flag: process.env.TAXASSIST_SEND_ENABLED }, null)
  const locked = lockedRuleIds(ctx.data.instructions)
  const confirmable = ctx.data.payslips.filter((s) => requirementFor(ctx.data, s).kind === "required")
  const completion = confirmationCompletion(ctx.data, ctx.data.payslips)

  return (
    <PeopleFrame user={user} persona={ctx.persona} path={path} asOf={ctx.asOf} title={`Payroll instruction · ${instr.label}`} subtitle="Employed people go to payroll; self-employed days route to profit split and never appear here.">
      <Panel title="Instruction" description={`Status ${instr.status} · content hash ${instr.contentHash} · idempotency key ${instr.idempotencyKey}`}>
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full min-w-[720px] text-sm">
            <thead className="bg-muted text-left text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">Person</th>
                <th className="px-3 py-2 font-medium">Employed days</th>
                <th className="px-3 py-2 font-medium">Hours</th>
                <th className="px-3 py-2 font-medium">Holiday pay</th>
                <th className="px-3 py-2 font-medium">SSP</th>
                <th className="px-3 py-2 font-medium">Gross</th>
                <th className="px-3 py-2 font-medium">Reconciliation</th>
              </tr>
            </thead>
            <tbody>
              {instr.lines.map((l) => {
                const row = recon.rows.find((r) => r.personId === l.personId)
                return (
                  <tr key={l.personId} className="border-t border-border align-top">
                    <td className="px-3 py-2">
                      <span className="font-medium text-foreground">{l.name}</span>
                      {[...l.blockers, ...l.notes].map((n) => (
                        <p key={n} className="text-xs text-muted-foreground">{n}</p>
                      ))}
                    </td>
                    <td className="px-3 py-2">{l.employedDays}</td>
                    <td className="px-3 py-2">{l.hours}</td>
                    <td className="px-3 py-2">{gbp(l.holidayPay)}</td>
                    <td className="px-3 py-2">{gbp(l.ssp)}</td>
                    <td className="px-3 py-2 font-medium">{gbp(l.gross)}</td>
                    <td className="px-3 py-2">
                      {row ? <Pill tone={row.status === "matched" || row.status === "explained" ? "good" : "bad"}>{row.status}</Pill> : "—"}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        <p className="text-sm text-foreground">
          Total {instr.totals.people} people · gross {gbp(instr.totals.gross)} · SSP {gbp(instr.totals.ssp)} · holiday {gbp(instr.totals.holidayPay)}
        </p>
        {recon.block && <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">{recon.block}</p>}
      </Panel>

      <Panel title="TaxAssist draft" description="Draft only. There is no send path in Stage 10.">
        <div className="flex flex-col gap-2 rounded-lg border border-border bg-card p-4 text-sm">
          <p className="text-foreground"><span className="text-muted-foreground">To</span> {draft.to}</p>
          <p className="text-foreground"><span className="text-muted-foreground">Subject</span> {draft.subject}</p>
          <pre className="whitespace-pre-wrap rounded-md bg-muted p-3 font-mono text-xs text-foreground">{draft.body}</pre>
          <p className="text-muted-foreground">Send: {sendBlock}</p>
          <a href={hrefWith("/api/people-system/export", ctx.persona)} className="self-start rounded-md border border-border px-3 py-1.5 font-medium text-foreground hover:bg-muted">
            Download {draft.attachmentName}
          </a>
        </div>
      </Panel>

      <Panel title="Payslip confirmations" description={`${completion.both} of ${completion.total} fully confirmed · ${completion.pending} pending · ${completion.unable} with a side unable to confirm. Manager side uses the manager in force for that payslip period.`}>
        <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-card">
          {confirmable.slice(-12).map((s) => {
            const st = confirmationState(ctx.data, s)
            const req = requirementFor(ctx.data, s)
            const mgr = req.kind === "required" && req.manager.kind === "assigned" ? nameOf(ctx.data, req.manager.personId) : "unable"
            return (
              <li key={s.id} className="flex flex-col gap-1 px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between">
                <span className="text-foreground">{nameOf(ctx.data, s.personId)} · <span className="font-mono text-xs">{s.periodEnd}</span> · manager {mgr}</span>
                <span className="flex gap-2">
                  <Pill tone={st?.manager === "confirmed" ? "good" : st?.manager === "unable" ? "bad" : "warn"}>manager {st?.manager}</Pill>
                  <Pill tone={st?.individual === "confirmed" ? "good" : st?.individual === "unable" ? "bad" : "warn"}>individual {st?.individual}</Pill>
                </span>
              </li>
            )
          })}
        </ul>
      </Panel>

      <Panel title="Statutory rules" description="A rule version used by an approved instruction is locked; corrections go in as a new proposed version needing a second HR approver.">
        <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-card">
          {ctx.data.rules.map((r) => (
            <li key={r.id} className="flex flex-col gap-1 px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between">
              <span className="text-foreground">{r.kind} v{r.version} from {r.effectiveFrom}</span>
              <span className="flex gap-2">
                <Pill tone={r.status === "approved" ? "good" : "warn"}>{r.status}</Pill>
                {locked.has(r.id) && <Pill>locked</Pill>}
              </span>
            </li>
          ))}
        </ul>
      </Panel>
    </PeopleFrame>
  )
}
