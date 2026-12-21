import "server-only"
import { sql } from "drizzle-orm"
import { db } from "@/lib/db"
import { getCompliancePeople } from "@/lib/compliance"

export type HrReportSubject = {
  barberId: number
  name: string
  siteName: string
  dateOfBirth: string | null
  apprenticeStartDate: string | null
  leavingDate: string | null
  isApprentice: boolean
  inComplianceSet: boolean
}

type Row = Record<string, unknown>
const rowsOf = (res: unknown) => ((res as { rows?: Row[] }).rows ?? []) as Row[]

/** Barber ids with any pay data in the app: payslips, wage records or weekly pay confirmations. */
async function idsWithPayData(): Promise<Set<number>> {
  const res = await db.execute(sql`
    select barber_id from apprentice_payslips where deleted_at is null
    union select barber_id from apprentice_wage_records
    union select barber_id from pay_week_confirmations where to_regclass('public.pay_week_confirmations') is not null
  `).catch(() => db.execute(sql`select barber_id from apprentice_payslips union select barber_id from apprentice_wage_records`))
  return new Set(rowsOf(res).map((r) => Number(r.barber_id)))
}

/** Everyone whose per-person HR report resolves: the apprentice compliance set plus anyone with pay data. */
export async function getReportableIds(): Promise<Set<number>> {
  const [compliance, pay] = await Promise.all([getCompliancePeople(), idsWithPayData()])
  return new Set([...compliance.map((c) => c.barberId), ...pay])
}

export async function getHrReportSubject(barberId: number): Promise<HrReportSubject | null> {
  const compliance = (await getCompliancePeople()).find((p) => p.barberId === barberId)
  if (compliance)
    return {
      barberId,
      name: compliance.name,
      siteName: compliance.siteName,
      dateOfBirth: compliance.dateOfBirth,
      apprenticeStartDate: compliance.apprenticeStartDate,
      leavingDate: compliance.leavingDate,
      isApprentice: true,
      inComplianceSet: true,
    }
  if (!(await idsWithPayData()).has(barberId)) return null
  const res = await db.execute(sql`
    select b.id, b.name, coalesce(s.name, '—') as site_name, b.is_apprentice,
           to_char(b.date_of_birth, 'YYYY-MM-DD') as dob,
           to_char(b.apprentice_start_date, 'YYYY-MM-DD') as start,
           to_char(b.leaving_date, 'YYYY-MM-DD') as leaving
    from barbers b left join sites s on s.id = b.site_id where b.id = ${barberId}
  `)
  const r = rowsOf(res)[0]
  if (!r) return null
  return {
    barberId,
    name: String(r.name),
    siteName: String(r.site_name),
    dateOfBirth: (r.dob as string | null) ?? null,
    apprenticeStartDate: (r.start as string | null) ?? null,
    leavingDate: (r.leaving as string | null) ?? null,
    isApprentice: Boolean(r.is_apprentice),
    inComplianceSet: false,
  }
}
