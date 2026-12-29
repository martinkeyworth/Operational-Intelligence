// New-person registration ("Register new person"), People area.
// Pure rules shared by the step 1/step 2 screens, server actions, the HR gaps view,
// the person's own prompt and tests. No server-only / database imports here.
//
// One record per person (barbers row). Employment type is the existing dated status
// (person_attribute_history attr 'employmentType'); Apprentice is the existing
// is_apprentice flag on top of Employed.
// A registration saved part-way is "Registration incomplete": every missing required
// Step 2 field is a flagged gap. It cannot be marked complete while any is missing.
// Records created before this feature have no registration status and are untouched.

import { PERSONAL_FIELDS, fieldLabel, missingPersonalDetails, type PersonalDetails, type PersonalKey } from "../personal-details-shared"

export const REGISTER_HREF = "/people/register"
export const registrationHref = (barberId: number) => `/people/register/${barberId}`

// ---------------------------------------------------------------------------
// Step 1 — basic information
// ---------------------------------------------------------------------------

export const REGISTRATION_TYPES = ["apprentice", "employed", "self-employed", "sublet"] as const
export type RegistrationType = (typeof REGISTRATION_TYPES)[number]

export const REGISTRATION_TYPE_LABEL: Record<RegistrationType, string> = {
  apprentice: "Apprentice",
  employed: "Employed",
  "self-employed": "Self-employed",
  sublet: "Sublet",
}

/** Apprentice is recorded as Employed plus the apprentice flag (existing model). */
export const employmentValueFor = (t: RegistrationType): "employed" | "self-employed" | "sublet" =>
  t === "apprentice" ? "employed" : t

export const roleFor = (t: RegistrationType): string =>
  t === "apprentice" ? "Apprentice" : t === "sublet" ? "Sublet holder" : "Barber"

export const START_DATE_LABEL = "Start date"
export const APPRENTICE_START_DATE_LABEL = "Sign-up start date"
export const APPRENTICE_START_DATE_HINT =
  "The apprenticeship sign-up start date. It must match the sign-up date on the ATS/VLE."

export const startDateLabel = (t: RegistrationType | null | undefined): string =>
  t === "apprentice" ? APPRENTICE_START_DATE_LABEL : START_DATE_LABEL

export type Step1Field = "fullName" | "employmentType" | "siteId" | "managerUserId" | "startDate"

export const STEP1_LABEL: Record<Step1Field, string> = {
  fullName: "Full name",
  employmentType: "Employment type",
  siteId: "Site",
  managerUserId: "Manager",
  startDate: START_DATE_LABEL,
}

export type Step1Values = {
  fullName: string
  employmentType: RegistrationType
  siteId: number
  managerUserId: string
  startDate: string
}

const ISO_RE = /^\d{4}-\d{2}-\d{2}$/
const validIso = (v: string) => ISO_RE.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v

/** All five Step 1 fields are required to proceed. Site and manager must be real options. */
export function validateStep1(
  raw: Partial<Record<Step1Field, string | null | undefined>>,
  ctx: { siteIds: readonly number[]; managerIds: readonly string[] },
): { ok: true; values: Step1Values } | { ok: false; errors: Partial<Record<Step1Field, string>> } {
  const errors: Partial<Record<Step1Field, string>> = {}
  const s = (k: Step1Field) => String(raw[k] ?? "").trim()

  const fullName = s("fullName").replace(/\s+/g, " ")
  if (!fullName) errors.fullName = "Enter the person's full name."
  else if (fullName.length > 80) errors.fullName = "Full name is too long."
  else if (!/\s/.test(fullName)) errors.fullName = "Enter a first name and surname."

  const type = s("employmentType") as RegistrationType
  if (!REGISTRATION_TYPES.includes(type)) errors.employmentType = "Choose an employment type."

  const siteId = Number(s("siteId"))
  if (!s("siteId")) errors.siteId = "Choose a site."
  else if (!Number.isInteger(siteId) || !ctx.siteIds.includes(siteId)) errors.siteId = "Choose a site from the list."

  const managerUserId = s("managerUserId")
  if (!managerUserId) errors.managerUserId = "Choose a manager."
  else if (!ctx.managerIds.includes(managerUserId)) errors.managerUserId = "Choose a manager from the list."

  const startDate = s("startDate")
  const startLabel = startDateLabel(REGISTRATION_TYPES.includes(type) ? type : null).toLowerCase()
  if (!startDate) errors.startDate = `Enter the ${startLabel}.`
  else if (!validIso(startDate)) errors.startDate = `Enter the ${startLabel} as a full date.`
  else if (startDate < "2000-01-01") errors.startDate = `Check the ${startLabel}.`

  if (Object.keys(errors).length) return { ok: false, errors }
  return { ok: true, values: { fullName, employmentType: type, siteId, managerUserId, startDate } }
}

// ---------------------------------------------------------------------------
// Step 2 — the three new fields (alongside the existing personal details)
// ---------------------------------------------------------------------------

export type RegistrationExtras = {
  /** One qualification per line. */
  qualificationsHeld: string | null
  /** true = evidence seen, false = recorded as not seen, null = not answered. */
  rightToWorkSeen: boolean | null
  rightToWorkSeenOn: string | null
  trainingRequirement: string | null
}

export const EMPTY_EXTRAS: RegistrationExtras = {
  qualificationsHeld: null,
  rightToWorkSeen: null,
  rightToWorkSeenOn: null,
  trainingRequirement: null,
}

export type ExtraKey = "qualificationsHeld" | "rightToWork" | "trainingRequirement"

export const EXTRA_FIELDS: readonly { key: ExtraKey; label: string; selfSuppliable: boolean }[] = [
  { key: "qualificationsHeld", label: "Qualifications held", selfSuppliable: true },
  { key: "rightToWork", label: "Right to work check", selfSuppliable: false },
  { key: "trainingRequirement", label: "Training requirement", selfSuppliable: false },
]

export const extraLabel = (k: ExtraKey) => EXTRA_FIELDS.find((f) => f.key === k)!.label

export const QUALIFICATIONS_MAX = 1000
export const TRAINING_MAX = 200

const blank = (v: string | null | undefined) => v == null || String(v).trim() === ""

/** Normalise the qualifications box to one trimmed item per line, blanks removed. */
export const normaliseQualifications = (v: string) =>
  v
    .split(/\r?\n/)
    .map((l) => l.trim().replace(/\s+/g, " "))
    .filter(Boolean)
    .join("\n")

export const qualificationsList = (v: string | null): string[] => (v ? v.split("\n").filter(Boolean) : [])

/**
 * Right to work is only complete once evidence has been SEEN and the date recorded.
 * "Not seen" is a recorded answer, but still a gap — nobody is registered without it.
 */
export function missingExtras(e: RegistrationExtras | null): ExtraKey[] {
  const out: ExtraKey[] = []
  if (blank(e?.qualificationsHeld)) out.push("qualificationsHeld")
  if (e?.rightToWorkSeen !== true || blank(e?.rightToWorkSeenOn)) out.push("rightToWork")
  if (blank(e?.trainingRequirement)) out.push("trainingRequirement")
  return out
}

export const gapLabelForExtra = (k: ExtraKey, e: RegistrationExtras | null): string =>
  k === "rightToWork" && e?.rightToWorkSeen === false ? "Right to work evidence not yet seen" : extraLabel(k)

export type RegistrationGap = { key: PersonalKey | ExtraKey; label: string; selfSuppliable: boolean }

/** Every required Step 2 field still missing, personal details first. */
export function registrationGaps(details: Partial<PersonalDetails> | null, extras: RegistrationExtras | null): RegistrationGap[] {
  return [
    ...missingPersonalDetails(details).map((k) => ({ key: k, label: fieldLabel(k), selfSuppliable: true })),
    ...missingExtras(extras).map((k) => ({
      key: k,
      label: gapLabelForExtra(k, extras),
      selfSuppliable: EXTRA_FIELDS.find((f) => f.key === k)!.selfSuppliable,
    })),
  ]
}

export const STEP2_REQUIRED_COUNT = PERSONAL_FIELDS.length + EXTRA_FIELDS.length

/** The cannot-complete-while-missing rule. */
export function canCompleteRegistration(
  details: Partial<PersonalDetails> | null,
  extras: RegistrationExtras | null,
): { ok: true } | { ok: false; missing: string[]; error: string } {
  const gaps = registrationGaps(details, extras)
  if (!gaps.length) return { ok: true }
  const missing = gaps.map((g) => g.label)
  return {
    ok: false,
    missing,
    error: `Registration can't be completed yet. Still missing: ${missing.join(", ")}.`,
  }
}

export type RegistrationStatus = "incomplete" | "complete"

export const REGISTRATION_STATE_LABEL: Record<RegistrationStatus, string> = {
  incomplete: "Registration incomplete",
  complete: "Registered",
}

/**
 * Validate submitted Step 2 extras. Only keys present are checked; an empty box means
 * "leave unchanged" (same rule as the personal details form — never clears a value).
 */
export function validateExtras(
  input: { qualificationsHeld?: string; rightToWorkSeen?: string; rightToWorkSeenOn?: string; trainingRequirement?: string },
  today: string,
  current: RegistrationExtras = EMPTY_EXTRAS,
): { ok: true; values: Partial<RegistrationExtras> } | { ok: false; error: string } {
  const values: Partial<RegistrationExtras> = {}

  if (input.qualificationsHeld != null && input.qualificationsHeld.trim()) {
    const q = normaliseQualifications(input.qualificationsHeld)
    if (q.length > QUALIFICATIONS_MAX) return { ok: false, error: "Qualifications held is too long." }
    values.qualificationsHeld = q
  }

  const seenRaw = (input.rightToWorkSeen ?? "").trim()
  if (seenRaw && seenRaw !== "yes" && seenRaw !== "no") return { ok: false, error: "Answer whether right to work evidence was seen." }
  if (seenRaw) values.rightToWorkSeen = seenRaw === "yes"

  const on = (input.rightToWorkSeenOn ?? "").trim()
  const seen = values.rightToWorkSeen ?? current.rightToWorkSeen
  if (on) {
    if (!validIso(on)) return { ok: false, error: "Enter the date the right to work evidence was seen as a full date." }
    if (on > today) return { ok: false, error: "The right to work date seen can't be in the future." }
    if (seen !== true) return { ok: false, error: "Only add the date seen once you've recorded the evidence as seen." }
    values.rightToWorkSeenOn = on
  } else if (values.rightToWorkSeen === false) {
    // Recording "not seen" clears any earlier date so the record can't claim a check that didn't happen.
    values.rightToWorkSeenOn = null
  }

  if (input.trainingRequirement != null && input.trainingRequirement.trim()) {
    const t = input.trainingRequirement.trim().replace(/\s+/g, " ")
    if (t.length > TRAINING_MAX) return { ok: false, error: "Training requirement is too long." }
    values.trainingRequirement = t
  }
  return { ok: true, values }
}

export type ExtraChange = { field: keyof RegistrationExtras; from: string | boolean | null; to: string | boolean | null }

/**
 * Which extras a save may write. HR may set or correct any of them. The person may
 * only fill their own blank qualifications — never the right to work check or the
 * training requirement, and never overwrite a value already on record.
 */
export function writableExtraChanges(
  current: RegistrationExtras,
  values: Partial<RegistrationExtras>,
  source: "self-supplied" | "hr-entered",
): ExtraChange[] {
  const out: ExtraChange[] = []
  for (const field of Object.keys(EMPTY_EXTRAS) as (keyof RegistrationExtras)[]) {
    if (!(field in values)) continue
    const to = values[field] ?? null
    const from = current[field] ?? null
    if (from === to) continue
    if (source === "self-supplied" && (field !== "qualificationsHeld" || !blank(from as string | null))) continue
    out.push({ field, from, to })
  }
  return out
}

/**
 * HR gaps view: add the new-field gaps and the "Registration incomplete" flag to the
 * existing personal-details completion rows. Only records in registration are touched;
 * every other row comes back unchanged.
 */
export function mergeRegistrationGaps<R extends { barberId: number; missingLabels: string[] }>(
  rows: R[],
  incomplete: Map<number, RegistrationExtras>,
): (R & { registrationIncomplete: boolean })[] {
  return rows.map((r) => {
    const extras = incomplete.get(r.barberId)
    if (!extras) return { ...r, registrationIncomplete: false }
    const extra = missingExtras(extras).map((k) => gapLabelForExtra(k, extras).toLowerCase())
    return { ...r, missingLabels: [...r.missingLabels, ...extra], registrationIncomplete: true }
  })
}

/** Every required field counted for completeness: six personal details + the three new fields. */
export const REQUIRED_FIELD_COUNT = STEP2_REQUIRED_COUNT

export type CompletionInputRow = {
  barberId: number
  name: string
  active: boolean
  hasLogin: boolean
  /** Personal-details keys already found missing (existing completion loader). */
  missing: PersonalKey[]
}

export type CompletionRow = CompletionInputRow & {
  missingLabels: string[]
  complete: boolean
  /** Any required field missing, for every record — not only ones created through registration. */
  registrationIncomplete: boolean
  awaitingPerson: boolean
  stateLabel: string
}

/**
 * HR gaps view over ALL records: a person is only complete when all nine required
 * fields are present. Existing records with the three new fields empty show them as
 * gaps. Who is asked follows the existing pattern: a person with a login and an active
 * record is asked for what they can supply themselves; everything else is HR to complete.
 */
export function buildCompletionRows(
  rows: CompletionInputRow[],
  registration: Map<number, { status: RegistrationStatus | null; extras: RegistrationExtras }>,
): CompletionRow[] {
  return rows.map((r) => {
    const reg = registration.get(r.barberId)
    const extras = reg?.extras ?? EMPTY_EXTRAS
    const extraGaps = missingExtras(extras)
    const missingLabels = [
      ...r.missing.map((k) => fieldLabel(k).toLowerCase()),
      ...extraGaps.map((k) => gapLabelForExtra(k, extras).toLowerCase()),
    ]
    const complete = missingLabels.length === 0
    const selfCanSupply =
      r.missing.length > 0 || (reg?.status === "incomplete" && extraGaps.includes("qualificationsHeld"))
    const awaitingPerson = !complete && r.hasLogin && r.active && selfCanSupply
    const stateLabel = complete
      ? "Complete"
      : awaitingPerson
        ? "Asked of the person"
        : r.hasLogin
          ? "HR to complete"
          : "HR to complete (no login)"
    return { ...r, missingLabels, complete, registrationIncomplete: !complete, awaitingPerson, stateLabel }
  })
}

export function completionSummary(rows: CompletionRow[]): string {
  const complete = rows.filter((r) => r.complete).length
  const open = rows.length - complete
  const awaiting = rows.filter((r) => r.awaitingPerson).length
  return `${complete} of ${rows.length} people have complete details (all ${REQUIRED_FIELD_COUNT} required fields) · ${open} registration${open === 1 ? "" : "s"} incomplete · ${awaiting} asked of the person in their own area · ${open - awaiting} HR to complete.`
}

/**
 * The "Mark registration complete" control on the Step 2 page. Always shown; disabled
 * with the missing fields named while anything required is missing, or once complete.
 */
export function completeControl(
  status: RegistrationStatus | null,
  gaps: { label: string }[],
): { visible: true; disabled: boolean; label: string; reason: string | null } {
  if (status === "complete") return { visible: true, disabled: true, label: "Registration complete", reason: "This registration is already marked complete." }
  if (gaps.length)
    return {
      visible: true,
      disabled: true,
      label: "Mark registration complete",
      reason: `Can't be marked complete yet. Still missing: ${gaps.map((g) => g.label).join(", ")}. Save the missing details first.`,
    }
  return { visible: true, disabled: false, label: "Mark registration complete", reason: null }
}

/** UK date for display, e.g. "29 Dec 2026". Pure, timezone-independent for yyyy-mm-dd. */
export function ukDate(iso: string | null | undefined): string {
  if (!iso) return ""
  const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/London" })
}

/** Who can start a registration (Step 1): HR and leaders. Step 2 personal details stay HR-only. */
export function canStartRegistration(u: { isOwner?: boolean; isHrLead?: boolean; isCompany?: boolean; canViewDashboard?: boolean }): boolean {
  return Boolean(u.isOwner || u.isHrLead || (u.isCompany && u.canViewDashboard))
}
export function canEditRegistrationDetails(u: { isOwner?: boolean; isHrLead?: boolean }): boolean {
  return Boolean(u.isOwner || u.isHrLead)
}

/** Items the person themselves is asked to supply in their own area. */
export function selfPromptGaps(
  details: Partial<PersonalDetails> | null,
  registration: { status: RegistrationStatus | null; extras: RegistrationExtras } | null,
): RegistrationGap[] {
  const personal = missingPersonalDetails(details).map((k) => ({ key: k, label: fieldLabel(k), selfSuppliable: true }))
  if (registration?.status !== "incomplete") return personal
  return [...personal, ...registrationGaps(null, registration.extras).filter((g) => g.selfSuppliable && g.key === "qualificationsHeld")]
}
