import { requireUser } from "@/lib/access"
import { redirect } from "next/navigation"
import Link from "next/link"
import { AppShell } from "@/components/app-shell"
import { PageHeader } from "@/components/ui-bits"
import { Card } from "@/components/ui/card"
import { buttonVariants } from "@/components/ui/button"
import { BarberRtbChart } from "@/components/barber-rtb-chart"
import { TeamSelfService } from "@/components/team-self-service"
import { PageContents } from "@/components/page-contents"
import { MyLearning } from "@/components/learning/my-learning"
import { RoleGuidePanel } from "@/components/team/role-guide-panel"
import { buildPersonGuide } from "@/lib/role-guide"
import { getMyLearningData } from "@/lib/learning"
import { getMyPayTerms } from "@/lib/pay-rates"
import { MyPayCard } from "@/components/my-pay-card"
import { getPendingRotaCount } from "@/lib/rota"
import { getApprenticeTasks } from "@/lib/hr-tasks"
import { HrTasksCard } from "@/components/hr-tasks-card"
import { MyDetailsCard } from "@/components/my-details-card"
import { loadPersonalDetails } from "@/lib/personal-details"
import { loadRegistration } from "@/lib/people/registration"
import { registrationGaps } from "@/lib/people/registration-shared"
import { PayslipsCard } from "@/components/payslips-card"
import { HolidayEntitlementCard } from "@/components/holiday-entitlement-card"
import { getHolidayRecord } from "@/lib/holiday"
import { STANDING_STATEMENT, loadStanding, standingWriteBlock } from "@/lib/nmw/standing"
import { StandingConfirmationsCard } from "@/components/nmw/standing-confirmations-card"
import { loadPayTimelines } from "@/lib/pay-oversight"
import { londonToday } from "@/lib/pay-rates"
import { getPayslipsFor } from "@/lib/payslips"
import { getSummaryPeriodsFor } from "@/lib/payroll-summary"
import { PayrollSummaryHistory } from "@/components/payroll-summary-history"
import { canManagePayslips } from "@/lib/access-rules"
import { db } from "@/lib/db"
import { barbers } from "@/lib/db/schema"
import { eq } from "drizzle-orm"
import { resolveBarberForUser, getBarberSelfView, ragForWeekTakings, RTB_TARGET } from "@/lib/team"
import { fmtWeekLong, fmtGBP } from "@/lib/format"
import { isCeoEmail } from "@/lib/access-types"
import { CheckCircle2, AlertCircle, GraduationCap } from "lucide-react"

export const dynamic = "force-dynamic"

export default async function TeamHomePage({
  searchParams,
}: {
  searchParams: Promise<{ barber?: string }>
}) {
  const user = await requireUser()
  const { barber: barberParam } = await searchParams

  // Leadership preview: dashboard users can review any barber's Team Area
  // exactly as that barber sees it, via /team?barber=<id>.
  const previewId = user.canViewDashboard ? Number(barberParam) : NaN
  const isPreview = Number.isFinite(previewId) && previewId > 0

  const barber = isPreview
    ? null
    : await resolveBarberForUser({ id: user.id, name: user.name, email: user.email })

  // A logged-in user with no linked barber record (e.g. a manager) shouldn't
  // land here unless previewing — send dashboard users to the team roster,
  // everyone else to no-access.
  if (!barber && !isPreview) {
    redirect(user.canViewDashboard ? "/people" : "/no-access")
  }

  const self = await getBarberSelfView(isPreview ? previewId : barber!.id)
  if (!self) redirect(user.canViewDashboard ? "/people" : "/no-access")
  const standing = await loadStanding(self.barber.id).catch(() => null)
  const payQueryHref = standing
    ? await loadPayTimelines([self.barber.id])
        .then(([t]) => {
          const latest = t?.weeks.filter((w) => w.finished).at(-1) ?? t?.weeks.at(-1)
          return latest ? `/team/pay-confirm?barber=${self.barber.id}&week=${latest.weekEnding}#pay-queries` : null
        })
        .catch(() => null)
    : null
  const [personal, registration] = await Promise.all([
    loadPersonalDetails(self.barber.id).catch(() => null),
    loadRegistration(self.barber.id).catch(() => null),
  ])
  const detailGaps = registrationGaps(personal?.details ?? null, registration?.extras ?? null).map((g) => g.label)

  const submitted = self.submission.submitted
  // The barber's own development area (1-2-1 self-prep, plan, PBC history).
  const [myLearning, myPay, rotaPending, hrTasks, [myDetails], payslips, holidayRecord, summaryPeriods] = await Promise.all([
    getMyLearningData(self.barber.id),
    getMyPayTerms(self.barber.id),
    self.barber.isApprentice ? getPendingRotaCount(self.barber.id) : Promise.resolve(null),
    self.barber.isApprentice ? getApprenticeTasks(self.barber.id) : Promise.resolve([]),
    db
      .select({
        phone: barbers.phone,
        homeAddress: barbers.homeAddress,
        emergencyContactName: barbers.emergencyContactName,
        emergencyContactPhone: barbers.emergencyContactPhone,
      })
      .from(barbers)
      .where(eq(barbers.id, self.barber.id)),
    // Self + HR only; leadership preview by anyone else gets null (no section).
    // Not gated on isApprentice: historical/ex-apprentices keep their payslips.
    // getPayslipsFor returns null unless the viewer is this person or HR.
    getPayslipsFor(user, self.barber.id),
    self.barber.isApprentice ? getHolidayRecord(self.barber.id, londonToday()) : Promise.resolve(null),
    getSummaryPeriodsFor(user, self.barber.id).catch(() => null),
  ])

  // Leadership (e.g. the CEO) hold a barber record purely so they can book
  // holiday/sickness — they don't submit weekly takings, and lib/submissions.ts
  // already excludes them from the expected-submitter roster. So don't nag them
  // for takings or show them a personal RTB chart they'll never populate.
  // In leadership preview we're looking at a real barber, so always show it.
  const showTakings = isPreview || user.isBarber
  // Their barber row says "Barber"; label the CEO honestly instead.
  const roleLabel = !isPreview && isCeoEmail(user.email) ? "CEO" : self.barber.role
  // Rendered in different positions depending on whether takings apply, so
  // holiday/sickness is the FIRST thing leadership see instead of being buried
  // below the takings cards on a phone.
  const selfServiceBlock = <TeamSelfService self={self} readOnly={isPreview} />

  // Personalised "how to use the dashboard" guide, combining every role this
  // person holds. Only shown for the real signed-in barber (in leadership
  // preview the viewer's capability flags wouldn't match the previewed barber).
  const guide = isPreview
    ? null
    : buildPersonGuide({
        name: self.barber.name,
        email: user.email,
        baseRole: self.barber.role,
        isApprentice: self.barber.isApprentice,
        canViewDashboard: user.canViewDashboard,
        isBarber: user.isBarber,
        isTrainingLead: user.isTrainingLead,
        isHrLead: user.isHrLead,
        isSocialMedia: user.isSocialMedia,
        leadAreas: user.leadAreas,
      })

  return (
    <AppShell user={user}>
      <PageHeader
        meta={isPreview ? "Team Area · Leadership preview" : "Team Area"}
        title={isPreview ? self.barber.name : `Hi, ${self.barber.name.split(" ")[0]}`}
        subtitle={`${roleLabel} · ${self.barber.siteName}`}
      />

      {isPreview && (
        <div className="px-5 pt-4 md:px-8">
          <Card className="flex flex-col gap-2 border-amber-500/50 p-4 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-foreground">
              {"You're viewing "}
              <span className="font-semibold">{self.barber.name}</span>
              {"'s Team Area exactly as they see it."}
            </p>
            <Link
              href={`/people/${self.barber.id}`}
              className={buttonVariants({ variant: "outline", size: "sm" })}
            >
              Manage HR profile
            </Link>
          </Card>
        </div>
      )}

      <div className="space-y-6 px-5 py-6 md:px-8">
        <PageContents
          items={[
            { href: "/my-holidays", label: "My holidays" },
            { href: "#holiday", label: "Holiday & sickness" },
            { href: "#one-to-one", label: "1-2-1 & 360" },
            { href: "#my-development", label: "CPD & training" },
            ...(payslips ? [{ href: "#payslips", label: "Payslips" }] : []),
            ...(myDetails ? [{ href: "#my-details", label: "My details" }] : []),
            ...(guide ? [{ href: "#guide", label: "Guide" }] : []),
          ]}
        />
        {/* Leadership don't submit takings, so their holiday/sickness self-service
            comes first — one tap from the pinned "My Holiday" tab, no scrolling. */}
        {!showTakings && selfServiceBlock}

        {!isPreview && <HrTasksCard tasks={hrTasks} />}

        {myPay && <MyPayCard pay={myPay} readOnly={isPreview} />}

        {holidayRecord && <HolidayEntitlementCard record={holidayRecord} />}

        {standing && (
          <StandingConfirmationsCard
            barberId={standing.barberId}
            kinds={standing.kinds}
            mode="self"
            statements={STANDING_STATEMENT}
            canHr={false}
            canIndividual={!isPreview && standing.subjectUserId === user.id}
            writeBlock={standingWriteBlock()}
            schemaReady={standing.schemaReady}
            payQueryHref={payQueryHref}
          />
        )}

        {payslips && (
          <PayslipsCard
            barberId={self.barber.id}
            payslips={payslips}
            isHr={canManagePayslips(user)}
            isSelf={!isPreview}
          />
        )}
        {summaryPeriods && <PayrollSummaryHistory periods={summaryPeriods} />}

        {rotaPending !== null && (
          <Link
            href={isPreview ? `/people/rota?barber=${self.barber.id}` : "/people/rota"}
            className="flex min-h-11 items-center justify-between gap-3 rounded-lg border border-border bg-card px-4 py-3"
          >
            <span className="flex flex-col gap-0.5">
              <span className="text-sm font-semibold text-foreground">My rota</span>
              <span className="text-xs text-muted-foreground">
                {rotaPending > 0
                  ? `${rotaPending === 1 ? "1 change" : `${rotaPending} changes`} to confirm`
                  : "Your working hours, Sunday to Saturday"}
              </span>
            </span>
            {rotaPending > 0 ? (
              <span className="rounded-full bg-primary px-2.5 py-0.5 text-xs font-semibold text-primary-foreground">
                {rotaPending}
              </span>
            ) : (
              <span className="text-sm text-muted-foreground" aria-hidden="true">
                {"›"}
              </span>
            )}
          </Link>
        )}

        {rotaPending !== null && (
          <Link
            href={isPreview ? `/team/hours?barber=${self.barber.id}` : "/team/hours"}
            className="flex min-h-11 items-center justify-between gap-3 rounded-lg border border-border bg-card px-4 py-3"
          >
            <span className="flex flex-col gap-0.5">
              <span className="text-sm font-semibold text-foreground">My hours &amp; pay</span>
              <span className="text-xs text-muted-foreground">
                Confirmed hours and the wage for each week
              </span>
            </span>
            <span className="text-sm text-muted-foreground" aria-hidden="true">
              {"›"}
            </span>
          </Link>
        )}

        {rotaPending !== null && !isPreview && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Link
              href="/team/declarations"
              className="flex min-h-11 flex-col justify-center gap-0.5 rounded-lg border border-border bg-card px-4 py-3"
            >
              <span className="text-sm font-semibold text-foreground">Weekly declaration</span>
              <span className="text-xs text-muted-foreground">Due 23:59 every Sunday</span>
            </Link>
            <Link
              href="/team/pay"
              className="flex min-h-11 flex-col justify-center gap-0.5 rounded-lg border border-border bg-card px-4 py-3"
            >
              <span className="text-sm font-semibold text-foreground">Payments &amp; receipts</span>
              <span className="text-xs text-muted-foreground">Confirm cash you&apos;ve been given</span>
            </Link>
          </div>
        )}

        {myDetails && (
          <div id="my-details" className="scroll-mt-24">
            <MyDetailsCard details={myDetails} missing={detailGaps} readOnly={isPreview} />
          </div>
        )}

        {/* 1. Weekly submission status — top of the page for actual barbers. */}
        {showTakings && (
        <Card
          className={`flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between ${
            submitted ? "border-emerald-500/40" : "border-amber-500/50"
          }`}
        >
          <div className="flex items-center gap-3">
            {submitted ? (
              <CheckCircle2 className="h-6 w-6 shrink-0 text-emerald-600" />
            ) : (
              <AlertCircle className="h-6 w-6 shrink-0 text-amber-600" />
            )}
            <div>
              <p className="text-sm font-semibold text-foreground">
                {submitted
                  ? `This week's takings submitted`
                  : `This week's takings are due`}
              </p>
              <p className="text-xs text-muted-foreground">
                Week ending {fmtWeekLong(self.submission.weekEnding)}
                {submitted ? ` · ${fmtGBP(self.submission.total)} recorded` : ""}
              </p>
            </div>
          </div>
          <Link
            href="/data-entry"
            className={`${buttonVariants({
              variant: submitted ? "outline" : "default",
              size: "sm",
            })} ${isPreview ? "pointer-events-none opacity-50" : ""}`}
            aria-disabled={isPreview}
            tabIndex={isPreview ? -1 : undefined}
          >
            {submitted ? "Edit takings" : "Submit takings"}
          </Link>
        </Card>
        )}

        {/* Your personalised guide to the dashboard (combines all your roles). */}
        {guide && (
          <div id="guide" className="scroll-mt-24">
            <RoleGuidePanel guide={guide} />
          </div>
        )}

        {/* Apprentice gate banner */}
        {self.apprentice && (
          <Card className="flex items-center gap-3 p-4">
            <GraduationCap className="h-5 w-5 text-muted-foreground" />
            <div className="flex-1">
              <p className="text-sm font-medium text-foreground">
                Apprentice progress — 3-month cutting & revenue gate
              </p>
              <p className="text-xs text-muted-foreground">
                {self.apprentice.pastGate
                  ? self.apprentice.rag === "green"
                    ? "Past the 3-month gate and earning revenue."
                    : "Past the 3-month gate — keep/separate decision needed."
                  : `${self.apprentice.daysToGate} days until the 3-month gate (due ${self.apprentice.gateDue}).`}
              </p>
            </div>
            
          </Card>
        )}

        {/* 2. Personal RTB target vs actuals chart. */}
        {showTakings && <BarberRtbChart data={self.takings} />}

        {/* 3. Their own weekly takings history. */}
        {showTakings && (
        <Card className="p-5">
          <h3 className="text-sm font-semibold text-foreground">Your weekly takings</h3>
          <p className="text-xs text-muted-foreground">
            Tracked against the {fmtGBP(RTB_TARGET)} weekly RTB target
          </p>
          {self.takings.length === 0 ? (
            <p className="mt-4 text-sm text-muted-foreground">
              No takings recorded yet. Submit your first week to start tracking.
            </p>
          ) : (
            <div className="mt-4 table-scroll">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-xs text-muted-foreground">
                    <th className="pb-2 font-medium">Week ending</th>
                    <th className="pb-2 text-right font-medium">Takings</th>
                    <th className="pb-2 text-right font-medium">vs £{RTB_TARGET}</th>
                    <th className="pb-2 text-right font-medium">vs target</th>
                  </tr>
                </thead>
                <tbody>
                  {self.takings
                    .slice()
                    .reverse()
                    .map((t) => {
                      const delta = t.actual - t.target
                      const rag = ragForWeekTakings(t.actual)
                      return (
                        <tr key={t.weekEnding} className="border-b border-border/50">
                          <td className="py-2 text-foreground">{fmtWeekLong(t.weekEnding)}</td>
                          <td className="py-2 text-right tabular-nums text-foreground">
                            {fmtGBP(t.actual)}
                          </td>
                          <td
                            className={`py-2 text-right tabular-nums ${
                              delta >= 0 ? "text-emerald-600" : "text-red-600"
                            }`}
                          >
                            {delta >= 0 ? "+" : ""}
                            {fmtGBP(delta)}
                          </td>
                          <td className="py-2">
                            <div className="flex justify-end">
                              
                            </div>
                          </td>
                        </tr>
                      )
                    })}
                </tbody>
              </table>
            </div>
          )}
        </Card>
        )}

        {/* 4. HR self-service: holiday, sickness, 1-2-1, 360 (already rendered
            above for leadership, who have no takings section). */}
        {showTakings && selfServiceBlock}

        {/* 5. My development: 1-2-1 self-prep + self-scoring, plan, PBC history. */}
        <div id="my-development" className="scroll-mt-24">
          <MyLearning data={myLearning} />
        </div>
      </div>
    </AppShell>
  )
}
