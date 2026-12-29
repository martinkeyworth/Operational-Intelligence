import Link from "next/link"
import { redirect } from "next/navigation"
import { requireUser } from "@/lib/access"
import { isHrUser } from "@/lib/access-rules"
import { AppShell } from "@/components/app-shell"
import { PageHeader } from "@/components/ui-bits"
import { loadCpdChasePreview } from "@/lib/cpd-chase"
import { CPD_SUMMARY_LEADERS, fmtRunDate } from "@/lib/cpd-chase-summary-shared"
import { canViewCpdChasePreview, fmtUkDateTime, previewTotals } from "@/lib/cpd-chase-preview-shared"
import { CpdPreviewList } from "@/components/learning/cpd-preview-list"
import { CpdRunLogList } from "@/components/learning/cpd-run-log-list"

export const dynamic = "force-dynamic"

export default async function CpdChasePreviewPage() {
  const user = await requireUser()
  const isLeader = CPD_SUMMARY_LEADERS.some((l) => l.email.toLowerCase() === user.email.toLowerCase())
  if (!canViewCpdChasePreview({ isHr: isHrUser(user), isLeader, canViewDashboard: user.canViewDashboard })) redirect("/my-work")

  const { runAt, sendEnabled, people, runs } = await loadCpdChasePreview()
  const totals = previewTotals(people)

  return (
    <AppShell user={user}>
      <PageHeader
        meta="Training"
        title="CPD chase preview"
        subtitle="Who the next daily chase will contact, and what each past run sent. Read-only."
      />
      <div className="flex flex-col gap-8 px-5 py-6 md:px-8">
        <section aria-labelledby="next-run" className="flex flex-col gap-4">
          <div className="flex flex-col gap-1">
            <h2 id="next-run" className="text-lg font-semibold text-balance">
              Next run: {fmtUkDateTime(runAt)} (UK)
            </h2>
            <p className="text-sm leading-relaxed text-muted-foreground text-pretty">
              {totals.people} {totals.people === 1 ? "person" : "people"}, {totals.chases} {totals.chases === 1 ? "chase" : "chases"} ·
              Luke {totals.luke} · Ravi {totals.ravi}.{" "}
              {sendEnabled ? "Sending is on." : "Sending is off here, so this run would be a dry run."}
            </p>
          </div>
          <CpdPreviewList people={people} />
        </section>

        <section aria-labelledby="run-log" className="flex flex-col gap-4">
          <h2 id="run-log" className="text-lg font-semibold text-balance">Run log</h2>
          <CpdRunLogList runs={runs.map((r) => ({ ...r, label: fmtRunDate(r.runDate) }))} />
        </section>

        <p className="text-sm">
          <Link href="/learning/cpd-chase-summaries" className="underline underline-offset-4">Chase summaries</Link>
          {" · "}
          <Link href="/learning/plans" className="underline underline-offset-4">Learning plans</Link>
        </p>
      </div>
    </AppShell>
  )
}
