import Link from "next/link"
import { RegistrationSummary } from "@/components/people/registration-summary"
import { loadRegistration } from "@/lib/people/registration"
import { notFound } from "next/navigation"
import { ArrowLeft, ChevronRight, Eye } from "lucide-react"
import { requireUser, getAllUsers, canRatePbc } from "@/lib/access"
import { AppShell } from "@/components/app-shell"
import { PageHeader } from "@/components/ui-bits"
import { AccessNotice } from "@/components/access-notice"
import { TeamMemberManager } from "@/components/team-member-manager"
import { PayslipsCard } from "@/components/payslips-card"
import { PayTimeline } from "@/components/pay/pay-timeline"
import { PayConfirmRequestButton } from "@/components/pay/pay-confirm-request-button"
import { VleReviewCard } from "@/components/people/vle-review-card"
import { HolidayEntitlementCard } from "@/components/holiday-entitlement-card"
import { getHolidayRecord } from "@/lib/holiday"
import { loadVleRecord } from "@/lib/vle/vle-review"
import { loginPersonFor, requestHistoryFor } from "@/lib/pay-confirm-request"
import { forceSendWeek, maskEmail, requestWeeks } from "@/lib/pay-confirm-request-shared"
import { RotaWeek } from "@/components/rota-week"
import { isCalendarConfigured } from "@/lib/google-calendar"
import { getBarberForUser, getTeamMemberDetail } from "@/lib/team"
import { getPayslipsFor } from "@/lib/payslips"
import { getSummaryPeriodsFor } from "@/lib/payroll-summary"
import { PayrollSummaryHistory } from "@/components/payroll-summary-history"
import { loadPayTimelines } from "@/lib/pay-oversight"
import { getRotaView } from "@/lib/rota"
import { londonToday } from "@/lib/pay-rates"
import { weekEndingFor } from "@/lib/rota-shared"
import {
  canManageApprentice,
  canManagePayslips,
  canRecordApprenticeHours,
  canUsePayAdmin,
  isRotaLeader,
} from "@/lib/access-rules"
import { loadDirectory } from "@/lib/people-tab"
import { hrReportLinkFor } from "@/lib/hr-report-shared"
import { getReportableIds } from "@/lib/hr-report"
import { breachExcludedBarberIds, breachPanelProps, hrWriteBlock, loadBreaches } from "@/lib/hr-exception-breach"
import { BreachPanel } from "@/components/hr/breach-panel"
import { loadContractTerms, loadRoutes, type RouteView } from "@/lib/breach-routes"
import { DebtsPanel, InvoicePanel } from "@/components/hr/invoice-panel"
import { loadInvoices, loadIssuer, loadPersonDebts, terminationInvoiceSchemaReady } from "@/lib/termination-invoices"
import { INVOICE_STATUS_LABEL, bankDetailsComplete } from "@/lib/termination-invoice-shared"
import { chargeFor, termsInForce } from "@/lib/breach-routes-shared"
import { canPlaceBreach } from "@/lib/breach-shared"
import { personLevel, personStatus } from "@/lib/people-tab-shared"
import { EmploymentTypeCard } from "@/components/people/employment-type-card"
import { PersonalDetailsCard } from "@/components/people/personal-details-card"
import { loadPersonalDetails } from "@/lib/personal-details"
import { ContractCard } from "@/components/people/contract-card"
import { ContractReceipts } from "@/components/people/contract-receipts"
import { loadReceipts, receiptsSchemaReady } from "@/lib/contracts/arrangements"
import { arrangementBasis } from "@/lib/contracts/arrangement-shared"
import { contractSchemaReady, contractWriteBlock, loadBreachFlags, loadContractHistory, loadOpenContractActions } from "@/lib/contracts/contract-register"
import { contractGaps } from "@/lib/contracts/contract-register-shared"
import type { EmploymentType } from "@/lib/people/types"
import { completionState } from "@/lib/personal-details-shared"
import { employmentWriteBlock } from "@/lib/people/employment-type"
import { HistoryEditorCard } from "@/components/people/history-editor-card"
import { historyWriteBlock, loadHistoryEditor } from "@/lib/people/history-editor"
import { canEditHistory } from "@/lib/people/history-editor-shared"
import { loadOneToOneInputs } from "@/lib/one-to-one-inputs"
import { OneToOneInputsSection } from "@/components/people/one-to-one-inputs"
import {
  FIRST_HR_INPUT_BARBER_ID,
  FIRST_HR_INPUT_NOTE,
  canEditEmploymentType,
  employmentDisplayLabel,
} from "@/lib/people/employment-type-shared"

export const dynamic = "force-dynamic"

type RecordLink = { href: string; label: string; detail: string }

function LinkList({ title, id, links }: { title: string; id: string; links: RecordLink[] }) {
  if (links.length === 0) return null
  return (
    <section id={id} aria-labelledby={`${id}-h`} className="scroll-mt-24 flex flex-col gap-2">
      <h2 id={`${id}-h`} className="text-sm font-semibold text-foreground">
        {title}
      </h2>
      <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-card">
        {links.map((l) => (
          <li key={l.href + l.label}>
            <Link href={l.href} className="flex min-h-14 items-center gap-3 px-4 py-3 hover:bg-secondary">
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="text-sm font-medium text-foreground">{l.label}</span>
                <span className="text-xs leading-relaxed text-muted-foreground">{l.detail}</span>
              </span>
              <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}

export default async function PersonRecordPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser()
  const { id } = await params
  const barberId = Number(id)
  if (!Number.isInteger(barberId) || barberId <= 0) notFound()

  const [people, own] = await Promise.all([loadDirectory(), getBarberForUser(user.id)])
  const person = people.find((p) => p.id === barberId)
  if (!person) notFound()

  const level = personLevel(user, person, own?.id ?? null)
  if (!level) {
    return (
      <AccessNotice
        user={user}
        meta="People"
        title="Not your record"
        reason="You can open your own record and, if you manage people, theirs. HR can open everyone's."
        backHref="/people"
        backLabel="Back to People"
      />
    )
  }

  const isSelf = person.userId === user.id || person.id === own?.id
  const isHr = canManagePayslips(user)
  const teamAdmin = level === "hr" || level === "admin"
  const canSeeRota =
    person.isApprentice &&
    (isSelf || isRotaLeader(user) || canManageApprentice(user, { siteId: person.siteId, active: person.active }))

  const today = londonToday()
  const [detail, users, payslips, timelines, rota, summaryPeriods] = await Promise.all([
    teamAdmin ? getTeamMemberDetail(barberId) : Promise.resolve(null),
    teamAdmin ? getAllUsers() : Promise.resolve([]),
    getPayslipsFor(user, barberId),
    isHr ? loadPayTimelines([barberId]).catch(() => []) : Promise.resolve([]),
    canSeeRota
      ? getRotaView({ barberId, name: person.name, siteName: person.siteName }, weekEndingFor(today))
      : Promise.resolve(null),
    getSummaryPeriodsFor(user, barberId).catch(() => null),
  ])
  const timeline = timelines[0] ?? null
  const personal = isHr ? await loadPersonalDetails(barberId).catch(() => null) : null
  const registration = isHr ? await loadRegistration(barberId).catch(() => null) : null
  const vleView = person.isApprentice && (isSelf || isHr || teamAdmin) ? await loadVleRecord(barberId).catch(() => null) : null
  const holidayRecord =
    person.isApprentice && (isSelf || isHr || teamAdmin) ? await getHolidayRecord(barberId, londonToday()).catch(() => null) : null
  const contractReady = isHr ? await contractSchemaReady().catch(() => false) : false
  const [contractHistory, contractActions, contractFlags] = contractReady
    ? await Promise.all([
        loadContractHistory(barberId).catch(() => []),
        loadOpenContractActions(barberId).catch(() => []),
        loadBreachFlags(barberId).catch(() => []),
      ])
    : [[], [], []]
  const receiptsReady = contractReady ? await receiptsSchemaReady().catch(() => false) : false
  const contractReceipts = receiptsReady ? await loadReceipts(barberId).catch(() => []) : []
  const basis = arrangementBasis(contractHistory[0] ?? null)
  const basisLabel = basis.ok
    ? basis.basis === "fixed"
      ? `Fixed amount, ${basis.frequency}. Due = the recorded amount each period.`
      : `Percentage of confirmed takings${basis.frequencyAssumed ? " (weekly, assumed)" : `, ${basis.frequency}`}. Due = % × confirmed takings; unconfirmed weeks are a data gap, never £0.`
    : `Not assessed: ${basis.reason}`
  const ownerRequestWeeks = (user.isOwner || isHr) && timeline ? requestWeeks(timeline.weeks) : []
  const forceSend = isHr && timeline ? { weekEnding: forceSendWeek(timeline.weeks) } : null
  const requestInfo =
    (user.isOwner || isHr) && timeline
      ? await Promise.all([loginPersonFor(barberId), requestHistoryFor([barberId])]).then(([login, hist]) => ({
          weeks: ownerRequestWeeks,
          email: login?.loginEmail ?? null,
          history: hist.get(barberId) ?? [],
        }))
      : null
  const employment = person.employment
  const breachExcluded = isHr ? (await breachExcludedBarberIds()).has(barberId) : true
  const breachData = isHr && !breachExcluded ? await loadBreaches([barberId]).catch(() => null) : null
  const breachBlock = isHr && canPlaceBreach(user) ? await hrWriteBlock() : null
  const [breachRoutes, termsRows] = breachData
    ? await Promise.all([loadRoutes(barberId).catch(() => new Map()), loadContractTerms(barberId).catch(() => [])])
    : [new Map(), []]
  const termsNow = termsInForce(termsRows, today)
  const contractTerms = termsNow
    ? {
        effectiveFrom: termsNow.effectiveFrom,
        chargeLabel: chargeFor(0, termsNow, today, today).label,
        sourceNote: termsNow.sourceNote,
        recordedByName: termsNow.recordedByName,
      }
    : null
  const invoiceReady = isHr ? await terminationInvoiceSchemaReady().catch(() => false) : false
  const [invoices, debts, issuer, invoiceBlock] = invoiceReady
    ? await Promise.all([
        breachData ? loadInvoices({ barberIds: [barberId] }, today).catch(() => []) : Promise.resolve([]),
        loadPersonDebts(barberId).catch(() => []),
        loadIssuer().catch(() => null),
        hrWriteBlock(),
      ])
    : [[], [], null, null]
  const invoicedRoutes = new Set(invoices.map((i) => i.routeId))
  const missingInvoices = [...(breachRoutes as Map<number, RouteView>).values()]
    .filter((r) => r.route === "termination-self-employed" && r.status === "issued" && !invoicedRoutes.has(r.id))
    .map((r) => ({ routeId: r.id, breachId: r.breachId }))
  const canEditEmployment = canEditEmploymentType(user)
  const historyEditor = isHr ? await loadHistoryEditor(barberId).catch(() => null) : null
  const canPlan = canRatePbc(user, person.managerUserId)
  const canSeeOneToOneInputs = isSelf || canPlan || teamAdmin
  const oneToOneInputs = canSeeOneToOneInputs ? await loadOneToOneInputs(barberId).catch(() => null) : null

  const history: RecordLink[] = []
  if (isHr) {
    history.push({
      href: `/people-system/B-${barberId}`,
      label: "Employment history",
      detail: "Role, site, manager and status changes with their dates and evidence.",
    })
    const reportable = await getReportableIds()
    history.push(hrReportLinkFor(barberId, reportable))
  }

  const work: RecordLink[] = []
  if (canSeeRota) {
    work.push({
      href: `/people/rota?barber=${barberId}`,
      label: "Rota pattern and changes",
      detail: "Repeating weekly pattern, one-off changes and days worked by week.",
    })
  }
  if (person.isApprentice && (isSelf || canRecordApprenticeHours(user))) {
    work.push({
      href: `/team/hours?barber=${barberId}`,
      label: "Hours",
      detail: "Weekly hours confirmed from the rota.",
    })
    work.push({
      href: `/team/declarations?barber=${barberId}`,
      label: "Declarations",
      detail: "Weekly manager and apprentice declarations.",
    })
  }
  if (person.isApprentice && canUsePayAdmin(user)) {
    work.push({ href: `/admin/wages?barber=${barberId}`, label: "Wages", detail: "Weekly wage records and payments." })
  }

  const time: RecordLink[] = []
  if (isSelf) {
    time.push({ href: "/my-holidays", label: "My holidays", detail: "Book holiday, see your balance and your requests." })
    time.push({ href: "/my-sickness", label: "My sickness", detail: "Report sickness and see your own record." })
  } else if (level === "manager") {
    time.push({ href: "/approvals", label: "Holiday approvals", detail: "Requests waiting for your decision." })
  }
  if (!isSelf && (level !== "self")) {
    time.push({ href: "/team/sickness", label: "Sickness & SSP", detail: "Recorded sickness, fit notes and SSP." })
  }

  const development: RecordLink[] = []
  if (canPlan) {
    development.push({
      href: `/learning/plans/${barberId}`,
      label: "CPD, training plan and 1-2-1s",
      detail: "Learning plan, current 1-2-1 and performance history.",
    })
  }
  if (isSelf) {
    development.push(
      { href: "/team#my-development", label: "My CPD & training", detail: "Your learning plan and training." },
      { href: "/team#one-to-one", label: "My 1-2-1s", detail: "Upcoming and past 1-2-1s." },
      { href: "/team#three-sixty", label: "My 360 feedback", detail: "Your 360 reviews." },
    )
  }

  return (
    <AppShell user={user}>
      <PageHeader
        meta={isSelf ? "People · My record" : "People"}
        title={person.name}
        subtitle={`${person.role}${person.isApprentice ? " · Apprentice" : ""} · ${person.siteName}`}
      />
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 md:px-8">
        <Link href="/people" className="inline-flex min-h-11 items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-4" aria-hidden="true" /> Back to People
        </Link>
        {teamAdmin && !isSelf && (
          <Link
            href={`/team?barber=${barberId}`}
            className="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-foreground hover:underline"
          >
            <Eye className="size-4" aria-hidden="true" /> See what they see
          </Link>
        )}
      </div>

      <div className="flex flex-col gap-8 px-5 pb-8 md:px-8">
        <section aria-labelledby="profile-h" className="flex flex-col gap-2">
          <h2 id="profile-h" className="text-sm font-semibold text-foreground">
            Profile
          </h2>
          <dl className="grid grid-cols-1 gap-px overflow-hidden rounded-lg border border-border bg-border sm:grid-cols-2 lg:grid-cols-4">
            {[
              ["Role", person.role],
              ["Site", person.siteName],
              ["Manager", person.managerName ?? "Not set"],
              ["Status", personStatus(person)],
              ["Employment type", employmentDisplayLabel(employment, person.isApprentice)],
            ].map(([k, v]) => (
              <div key={k} className="flex flex-col gap-1 bg-card px-4 py-3">
                <dt className="text-xs text-muted-foreground">{k}</dt>
                <dd className="text-sm font-medium text-foreground">{v}</dd>
              </div>
            ))}
          </dl>
        </section>

        {employment && (
          <EmploymentTypeCard
            barberId={barberId}
            status={employment}
            canEdit={canEditEmployment}
            writeLock={canEditEmployment ? employmentWriteBlock() : null}
            flagNote={
              barberId === FIRST_HR_INPUT_BARBER_ID && employment.kind === "unevidenced" && (isHr || isSelf)
                ? FIRST_HR_INPUT_NOTE
                : null
            }
            today={today}
          />
        )}

        {personal && (
          <PersonalDetailsCard
            barberId={barberId}
            details={personal.details}
            ready={personal.ready}
            state={completionState({
              hasLogin: person.userId != null,
              active: Boolean(person.active),
              details: personal.details,
            })}
          />
        )}

        {personal?.ready && registration && (
          <RegistrationSummary
            barberId={barberId}
            status={registration.status}
            extras={registration.extras}
            details={personal.details}
            completedAt={registration.completedAt}
          />
        )}

        {isHr && (
          <ContractCard
            barberId={barberId}
            name={person.name}
            contract={contractHistory[0] ?? null}
            historyCount={contractHistory.length}
            gaps={contractGaps(
              contractHistory[0] ?? null,
              !employment || employment.kind === "unevidenced" ? null : (employment.kind as EmploymentType),
            )}
            openActions={contractActions}
            flags={contractFlags}
            ready={contractReady}
            writeBlock={contractWriteBlock()}
          />
        )}

        {isHr && contractReady && contractHistory[0]?.status === "on-file" && (
          <ContractReceipts
            barberId={barberId}
            basisLabel={basisLabel}
            receipts={contractReceipts}
            ready={receiptsReady}
            writeBlock={contractWriteBlock()}
          />
        )}

        {historyEditor && (
          <HistoryEditorCard
            barberId={barberId}
            rows={historyEditor.rows}
            names={historyEditor.names}
            siteChoices={historyEditor.siteChoices}
            managerChoices={historyEditor.managerChoices}
            canEdit={canEditHistory(user)}
            selfRecord={historyEditor.targetUserId === user.id}
            writeLock={canEditHistory(user) ? historyWriteBlock() : null}
            today={today}
          />
        )}

        {breachData && (
          <BreachPanel
            barberId={barberId}
            personName={person.name}
            canPlace={canPlaceBreach(user)}
            writeBlock={breachBlock}
            {...breachPanelProps(breachData.get(barberId))}
            routes={Object.fromEntries(breachRoutes)}
            contractTerms={contractTerms}
            invoicesByBreach={Object.fromEntries(
              invoices.map((i) => [i.breachId, { id: i.id, number: i.number, statusLabel: INVOICE_STATUS_LABEL[i.status], balancePence: i.balancePence }]),
            )}
          />
        )}

        {invoiceReady && breachData && (
          <InvoicePanel
            barberId={barberId}
            invoices={invoices}
            missing={missingInvoices}
            bankComplete={issuer ? bankDetailsComplete(issuer) : false}
            writeBlock={invoiceBlock}
            today={today}
          />
        )}
        {invoiceReady && <DebtsPanel debts={debts} writeBlock={invoiceBlock} />}

        <LinkList id="history" title="Employment history & documents" links={history} />

        {rota && (
          <section id="rota" aria-labelledby="rota-h" className="scroll-mt-24 flex flex-col gap-2">
            <h2 id="rota-h" className="text-sm font-semibold text-foreground">
              Rota this week
            </h2>
            <RotaWeek days={rota.days} totalPaidMins={rota.totalPaidMins} />
          </section>
        )}
        <LinkList id="work" title="Rota, hours & declarations" links={work} />

        {(payslips || timeline || summaryPeriods?.length) && (
          <section id="pay" aria-labelledby="pay-h" className="scroll-mt-24 flex flex-col gap-4">
            <h2 id="pay-h" className="text-sm font-semibold text-foreground">
              Pay & payslips
            </h2>
            {payslips && <PayslipsCard barberId={barberId} payslips={payslips} isHr={isHr} isSelf={isSelf} />}
            {summaryPeriods && <PayrollSummaryHistory periods={summaryPeriods} />}
            {timeline && <PayTimeline t={timeline} />}
            {requestInfo && (
              <div className="rounded-lg border border-border bg-card p-4">
                <h3 className="mb-1 text-sm font-semibold text-foreground">Pay-confirmation request</h3>
                <p className="mb-3 text-xs leading-relaxed text-muted-foreground">
                  {requestInfo.weeks.length} individual {requestInfo.weeks.length === 1 ? "week" : "weeks"} outstanding:{" "}
                  {requestInfo.weeks.join(", ")}
                </p>
                <PayConfirmRequestButton
                  personId={barberId}
                  personName={person.name}
                  outstanding={requestInfo.weeks.length}
                  maskedRecipient={requestInfo.email ? maskEmail(requestInfo.email) : null}
                  history={requestInfo.history}
                  showStandard={user.isOwner}
                  forceSend={forceSend}
                />
              </div>
            )}
          </section>
        )}

        {vleView && (
          <section id="vle-reviews" aria-labelledby="vle-reviews-h" className="scroll-mt-24 flex flex-col gap-2">
            <h2 id="vle-reviews-h" className="text-sm font-semibold text-foreground">
              Apprentice evidence — training provider
            </h2>
            <VleReviewCard view={vleView} />
          </section>
        )}
        {holidayRecord && <HolidayEntitlementCard record={holidayRecord} />}

        <LinkList id="time-off" title="Holiday & sickness" links={time} />
        {oneToOneInputs && <OneToOneInputsSection inputs={oneToOneInputs} isSelf={isSelf} />}
        <LinkList id="development" title="CPD, training, 1-2-1s & 360s" links={development} />

        {detail && (
          <section id="manage" aria-labelledby="manage-h" className="scroll-mt-24 flex flex-col gap-3">
            <h2 id="manage-h" className="text-sm font-semibold text-foreground">
              HR profile, holiday, 1-2-1s & 360s
            </h2>
            <TeamMemberManager
              detail={detail}
              users={users.map((u) => ({ id: u.id, name: u.name, email: u.email }))}
              calendarEnabled={isCalendarConfigured()}
            />
          </section>
        )}
      </div>
    </AppShell>
  )
}
