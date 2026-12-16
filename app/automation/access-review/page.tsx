import Link from "next/link"
import { requireUser } from "@/lib/access"
import { isHr } from "@/lib/ownership-shared"
import { getAccessReview, londonToday } from "@/lib/automation"
import { reviewOverdue } from "@/lib/governance-automation-shared"
import { AutomationFrame, Section, Pill, Empty, fmtDate, inputCls } from "@/components/automation/frame"
import { ActionForm } from "@/components/automation/action-form"
import { startAccessReview, decideAccess, approveAccess, completeAccessReview } from "../actions"

export const metadata = { title: "Monthly access review" }

export default async function AccessReviewPage() {
  const user = await requireUser()
  const allowed = isHr(user)
  const today = londonToday()
  const data = allowed ? await getAccessReview(today) : null
  const decisions = new Map((data?.decisions ?? []).map((d) => [d.subjectKey, d]))
  const overdue = data?.review ? reviewOverdue(data.dueOn, data.review.status, today) : data ? today > data.dueOn : false

  return (
    <AutomationFrame
      user={user}
      allowed={allowed}
      title="Monthly access review"
      subtitle={data ? `Item 5. Review ${data.period}, due ${fmtDate(data.dueOn)}. Changes and removals need a second HR person to approve; the change itself is made in People & Access.` : "Item 5."}
      reason="The access review is HR only."
    >
      {data && (
        <>
          <div className="flex flex-wrap items-center gap-3 text-sm">
            {data.review ? <Pill tone={data.review.status === "completed" ? "good" : overdue ? "bad" : "warn"}>{data.review.status}{overdue ? " · overdue" : ""}</Pill> : <Pill tone={overdue ? "bad" : "muted"}>Not started{overdue ? " · overdue" : ""}</Pill>}
            {!data.review && <ActionForm action={startAccessReview} label="Start this month's review" />}
            {data.review && data.review.status !== "completed" && <ActionForm action={completeAccessReview} label="Complete review" variant="outline" />}
            {data.review?.completedAt && <span className="text-muted-foreground">Completed by {data.review.completedByName} {fmtDate(data.review.completedAt)}</span>}
          </div>
          <Section title={`People (${data.subjects.length})`}>
            {data.subjects.length === 0 ? <Empty>No people.</Empty> : (
              <ul className="flex flex-col gap-2">
                {data.subjects.map((s) => {
                  const d = decisions.get(s.key)
                  return (
                    <li key={s.key} className="flex flex-col gap-2 rounded-md border border-border bg-card p-3 text-sm lg:flex-row lg:items-start lg:justify-between">
                      <div className="flex flex-col gap-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold">{s.name}</span>
                          <Pill tone={s.state === "active" ? "good" : s.state === "suspended" ? "bad" : "muted"}>{s.state}</Pill>
                          {s.roles.map((r) => <Pill key={r}>{r}</Pill>)}
                        </div>
                        <span className="text-muted-foreground">{s.email ?? "no login"} · {s.site ?? "no site"} · manager {s.manager ?? "—"} · last active {fmtDate(s.lastActive)}</span>
                      </div>
                      {data.review && data.review.status !== "completed" && (
                        d ? (
                          <div className="flex flex-col gap-1 lg:items-end">
                            <span>{d.decision} by {d.decidedByName}{d.note ? ` · ${d.note}` : ""}</span>
                            {d.decision !== "keep" && !d.approvedAt && (
                              <ActionForm action={approveAccess} label="Approve (second HR)" variant="outline">
                                <input type="hidden" name="id" value={d.id} />
                                <input name="changeMadeNote" placeholder="What was changed in People & Access" className={inputCls} />
                              </ActionForm>
                            )}
                            {d.approvedAt && <span className="text-muted-foreground">Approved by {d.approvedByName}{d.changeMadeNote ? ` · ${d.changeMadeNote}` : ""}</span>}
                          </div>
                        ) : (
                          <ActionForm action={decideAccess} label="Record" className="lg:w-80">
                            <input type="hidden" name="subjectKey" value={s.key} />
                            <select name="decision" className={inputCls}>
                              <option value="keep">Keep</option>
                              <option value="change">Change</option>
                              <option value="remove">Remove</option>
                            </select>
                            <input name="note" placeholder="Note (required for change/remove)" className={inputCls} />
                          </ActionForm>
                        )
                      )}
                    </li>
                  )
                })}
              </ul>
            )}
          </Section>
          <p className="text-sm text-muted-foreground">
            Make the actual change in <Link href="/admin/people" className="underline">People & Access</Link>, then note it on the decision.
          </p>
        </>
      )}
    </AutomationFrame>
  )
}
