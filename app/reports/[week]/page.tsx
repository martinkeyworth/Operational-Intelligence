import Link from "next/link"
import { eq } from "drizzle-orm"
import { requireDashboard } from "@/lib/access"
import { db } from "@/lib/db"
import { weeklyReports } from "@/lib/db/schema"
import { AppShell } from "@/components/app-shell"
import { PageHeader } from "@/components/ui-bits"
import { Card } from "@/components/ui/card"
import { NarrativeForm } from "@/components/narrative-form"
import { RootCausePanel } from "@/components/root-cause-panel"
import { SendReportNow } from "@/components/send-report-now"
import { fmtDate } from "@/lib/format"
import { sanitizeStoredAiText } from "@/lib/muse/sanitize-shared"
import { getOrCreateReport } from "@/lib/reporting"
import { fmtWeekLong, getReportWeekFigures } from "@/lib/data"
import { reportScorecard } from "@/lib/numbers-shared"
import { ReportSocialSection } from "@/components/social/report-social-section"
import { loadSocialClose, socialSchemaReady } from "@/lib/social/store"

const gbp = (n: number) =>
  `£${n.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
import {
  saveCosminNarrative,
  saveMartinResponse,
} from "@/app/reports/narrative-actions"
import { ArrowLeft, ArrowDown } from "lucide-react"

function Prose({ text }: { text: string | null }) {
  if (!text)
    return (
      <p className="text-sm italic text-muted-foreground">Not yet submitted.</p>
    )
  return (
    <div className="space-y-2 text-sm leading-relaxed text-foreground">
      {text.split(/\n{2,}/).map((p, i) => (
        <p key={i} className="text-pretty">
          {p}
        </p>
      ))}
    </div>
  )
}

export default async function ReportPage({
  params,
}: {
  params: Promise<{ week: string }>
}) {
  const { week } = await params
  const user = await requireDashboard()

  // Ensure a row exists so the narrative/response forms always save (and so a
  // COO/CEO arriving from the chase email lands on a persistable page).
  await getOrCreateReport(week)
  const [report] = await db
    .select()
    .from(weeklyReports)
    .where(eq(weeklyReports.weekEnding, week))

  const figures = await getReportWeekFigures(week)
  const scorecard = reportScorecard(figures)
  const socialClose = (await socialSchemaReady()) ? await loadSocialClose(week).catch(() => null) : null

  const isCosmin = user.email.toLowerCase().startsWith("cosmin@")
  const isMartin = user.email.toLowerCase().startsWith("martin@")

  // Is the signed-in user the person currently being asked to act? Drives the
  // prominent "your input needed" prompt at the top of the page.
  const cooNeedsInput = isCosmin && !report?.cosminNarrativeAt
  const ceoNeedsInput = isMartin && !report?.martinResponseAt
  const youNeedToAct = cooNeedsInput || ceoNeedsInput

  // Leadership inputs still missing — surfaced on the owner "send now" override
  // so it's clear what the report will go out without.
  const pendingLeadership: string[] = []
  if (!report?.cosminNarrative) pendingLeadership.push("COO narrative")
  if (!report?.martinResponse) pendingLeadership.push("CEO response")

  return (
    <AppShell user={user}>
      <PageHeader
        meta={`Weekly board report · w/e ${fmtWeekLong(week)}`}
        title="Weekly Board Report"
        subtitle="AI week-on-week analysis and leadership narrative. Figures are counts and values only."
      >
        <div className="flex flex-col items-end">
          <span className="text-2xl font-bold tabular-nums text-foreground">
            {gbp(figures.takings)}
          </span>
          <span className="text-xs text-muted-foreground">Takings this week</span>
        </div>
      </PageHeader>

      <div className="space-y-6 px-5 py-6 md:px-8">
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to dashboard
        </Link>

        {youNeedToAct && (
          <a
            href="#leadership-input"
            className="flex items-center justify-between gap-4 rounded-lg border border-primary/40 bg-primary/10 px-5 py-4 transition-colors hover:bg-primary/15"
          >
            <div className="min-w-0">
              <p className="text-sm font-semibold text-foreground">
                {cooNeedsInput
                  ? "Your COO narrative is needed to advance this week"
                  : "Your CEO response is needed to advance this week"}
              </p>
              <p className="mt-0.5 text-sm text-muted-foreground text-pretty">
                {cooNeedsInput
                  ? "Review the AI analysis below, then add your narrative. The CEO response and board report unlock once you submit."
                  : "Review the AI analysis and COO narrative below, then add your response. The consolidated board report unlocks once you submit."}
              </p>
            </div>
            <span className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground">
              Jump to your input
              <ArrowDown className="h-4 w-4" />
            </span>
          </a>
        )}

        <Card className="p-5">
          <h2 className="text-sm font-semibold text-foreground">
            Week figures · w/e {fmtWeekLong(week)}
          </h2>
          <dl className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <dt className="text-xs text-muted-foreground">
                Takings (subletting excluded)
              </dt>
              <dd className="text-lg font-semibold tabular-nums text-foreground">
                {gbp(figures.takings)}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">RTB returned</dt>
              <dd className="text-lg font-semibold tabular-nums text-foreground">
                {gbp(figures.rtbReturned)}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">RTB expected</dt>
              <dd className="text-lg font-semibold tabular-nums text-foreground">
                {gbp(figures.rtbExpected)}
              </dd>
            </div>
          </dl>
        </Card>

        <Card className="overflow-hidden">
          <div className="border-b border-border px-5 py-3">
            <h2 className="text-sm font-semibold text-foreground">
              Scorecard — computed from this week&apos;s data
            </h2>
          </div>
          {scorecard.length === 0 ? (
            <p className="px-5 py-3 text-sm text-muted-foreground">
              No metric can be computed from this week&apos;s data yet.
            </p>
          ) : (
            <div className="divide-y divide-border">
              {scorecard.map((m) => (
                <div
                  key={m.key}
                  className="flex items-center justify-between gap-4 px-5 py-3 text-sm"
                >
                  <div className="min-w-0">
                    <p className="font-medium text-foreground">{m.label}</p>
                    <p className="text-xs text-muted-foreground">{m.detail}</p>
                  </div>
                  <span className="tabular-nums text-foreground">{m.pct}%</span>
                </div>
              ))}
            </div>
          )}
        </Card>

        <ReportSocialSection close={socialClose} weekEnding={week} />

        <Card className="p-5">
          <h2 className="text-sm font-semibold text-foreground">
            AI week-on-week analysis
          </h2>
          <div className="mt-3">
            <Prose text={sanitizeStoredAiText(report?.aiAnalysis)} />
          </div>
          {!report?.aiAnalysis && (
            <p className="mt-2 text-xs text-muted-foreground">
              The analysis is generated automatically each Saturday at 6:50pm.
            </p>
          )}
        </Card>

        <RootCausePanel weekEnding={week} />

        <section
          id="leadership-input"
          className="grid scroll-mt-24 gap-6 md:grid-cols-2"
        >
          {isCosmin || user.isOwner ? (
            <NarrativeForm
              weekEnding={week}
              field="narrative"
              label="COO narrative (Cosmin)"
              placeholder="Add your narrative to accompany the AI analysis…"
              initialValue={report?.cosminNarrative ?? null}
              action={saveCosminNarrative}
            />
          ) : (
            <Card className="p-5">
              <h3 className="text-sm font-semibold text-foreground">
                COO narrative (Cosmin)
              </h3>
              <div className="mt-3">
                <Prose text={report?.cosminNarrative ?? null} />
              </div>
            </Card>
          )}

          {isMartin || user.isOwner ? (
            <NarrativeForm
              weekEnding={week}
              field="response"
              label="CEO response (Martin)"
              placeholder="Add your response to the analysis and narrative…"
              initialValue={report?.martinResponse ?? null}
              action={saveMartinResponse}
            />
          ) : (
            <Card className="p-5">
              <h3 className="text-sm font-semibold text-foreground">
                CEO response (Martin)
              </h3>
              <div className="mt-3">
                <Prose text={report?.martinResponse ?? null} />
              </div>
            </Card>
          )}
        </section>

        {report?.reportSentAt ? (
          <p className="text-xs text-muted-foreground">
            Board report sent{" "}
            {fmtDate(new Date(report.reportSentAt).toISOString())}.
          </p>
        ) : user.isOwner ? (
          <SendReportNow weekEnding={week} pendingLabels={pendingLeadership} />
        ) : null}
      </div>
    </AppShell>
  )
}
