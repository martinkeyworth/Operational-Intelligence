// Barber contact pipeline — pure policy (no DB, no IO).
//
// Stages: Connected -> Interested / Not interested -> Interview -> Rejected / Hired.
// Chair terms come from Martin verbatim (CHAIR_TERMS) and must not be
// embellished. No message is "sent" without Martin's approval of the exact
// recipient + exact text (approvalHash), and nothing in this module sends.

import { createHash } from "node:crypto"

export const PIPELINE_STAGES = [
  "Connected",
  "Interested",
  "Not interested",
  "Interview",
  "Rejected",
  "Hired",
] as const
export type PipelineStage = (typeof PIPELINE_STAGES)[number]

export const TERMINAL_STAGES: readonly PipelineStage[] = ["Rejected", "Hired"]

const TRANSITIONS: Record<PipelineStage, readonly PipelineStage[]> = {
  Connected: ["Interested", "Not interested"],
  Interested: ["Interview", "Not interested"],
  // A candidate who said no may come back on their own; we never chase them.
  "Not interested": ["Interested"],
  Interview: ["Rejected", "Hired"],
  Rejected: [],
  Hired: [],
}

export function allowedNextStages(from: PipelineStage): readonly PipelineStage[] {
  return TRANSITIONS[from]
}

export function canTransition(from: PipelineStage, to: PipelineStage): boolean {
  return TRANSITIONS[from].includes(to)
}

/** Only Connected/Interested/Interview candidates may receive a follow-up. */
export function isChaseable(stage: PipelineStage): boolean {
  return stage === "Connected" || stage === "Interested" || stage === "Interview"
}

export function isPipelineStage(v: string): v is PipelineStage {
  return (PIPELINE_STAGES as readonly string[]).includes(v)
}

/**
 * Map a legacy recruitment_candidates row (Contacted -> Interview -> Offer ->
 * Hired, status Active | Rejected | Withdrawn) onto the new stages. Read-time
 * only — no legacy row is deleted or rewritten by this function.
 */
export function mapLegacyStage(stage: string, status: string): { stage: PipelineStage; note: string | null } {
  if (isPipelineStage(stage) && stage !== "Interview") {
    return { stage, note: null }
  }
  if (status === "Rejected") return { stage: "Rejected", note: null }
  if (status === "Withdrawn") return { stage: "Not interested", note: "Legacy status Withdrawn" }
  switch (stage) {
    case "Contacted":
      return { stage: "Connected", note: null }
    case "Interview":
      return { stage: "Interview", note: null }
    case "Offer":
      return { stage: "Interview", note: "Legacy stage Offer — no Offer stage in the new pipeline; decide Hired or Rejected" }
    case "Hired":
      return { stage: "Hired", note: null }
    default:
      return { stage: "Connected", note: `Unknown legacy stage "${stage}" — check` }
  }
}

// --- Owners ----------------------------------------------------------------

/** Martin signs the outreach as CEO and is the only approver. He is not the From mailbox. */
export const APPROVER = { name: "Martin Wallis-Keyworth", title: "CEO", email: "martin@lessthanzerobarbers.com" } as const
export const FOLLOW_UP_OWNERS = [
  { key: "luke", name: "Luke Dilly", email: "luke@lessthanzerobarbers.com" },
  { key: "cosmin", name: "Cosmin Șustăr", email: "cosmin@lessthanzerobarbers.com" },
] as const
export type FollowUpOwnerKey = (typeof FOLLOW_UP_OWNERS)[number]["key"]

export function ownerForEmail(email: string | null | undefined): FollowUpOwnerKey | null {
  const e = (email ?? "").toLowerCase()
  return FOLLOW_UP_OWNERS.find((o) => o.email === e)?.key ?? null
}

export function isApprover(email: string | null | undefined): boolean {
  return (email ?? "").toLowerCase() === APPROVER.email
}

// --- Functional sender mailboxes (Martin, 21 Dec) ----------------------------

export const CANDIDATE_TYPES = [
  "barber-chair",
  "apprentice-placement",
  "training-prospect",
  "employer-academy",
] as const
export type CandidateType = (typeof CANDIDATE_TYPES)[number]

export const CANDIDATE_TYPE_LABEL: Record<CandidateType, string> = {
  "barber-chair": "Barber looking for a chair / job",
  "apprentice-placement": "Apprentice looking for a placement",
  "training-prospect": "Training prospect",
  "employer-academy": "Employer looking for a training academy",
}

export function isCandidateType(v: unknown): v is CandidateType {
  return typeof v === "string" && (CANDIDATE_TYPES as readonly string[]).includes(v)
}

export const MAILBOXES = {
  hr: {
    key: "hr",
    address: "hr@lessthanzerobarbers.com",
    function: "HR",
    replyOwners: [
      { name: "Luke Dilly", email: "luke@lessthanzerobarbers.com" },
      { name: "Cosmin Șustăr", email: "cosmin@lessthanzerobarbers.com" },
    ],
  },
  training: {
    key: "training",
    address: "training@lessthanzerobarbers.com",
    function: "Training",
    replyOwners: [{ name: "Ravi Bhachoo", email: "ravi@lessthanzerobarbers.com" }],
  },
} as const
export type MailboxKey = keyof typeof MAILBOXES

const MAILBOX_FOR_TYPE: Record<CandidateType, MailboxKey> = {
  "barber-chair": "hr",
  "apprentice-placement": "hr",
  "training-prospect": "training",
  "employer-academy": "training",
}

export type OutreachRoute = {
  mailbox: MailboxKey
  fromAddress: string
  replyTo: string
  replyFunction: string
  replyOwners: readonly { name: string; email: string }[]
}

/** From + Reply-To mailbox and reply owners for a candidate type. null = type not set (never guessed). */
export function routeOutreach(type: CandidateType | null | undefined): OutreachRoute | null {
  if (!isCandidateType(type)) return null
  const m = MAILBOXES[MAILBOX_FOR_TYPE[type]]
  return { mailbox: m.key, fromAddress: m.address, replyTo: m.address, replyFunction: m.function, replyOwners: m.replyOwners }
}

// --- Template --------------------------------------------------------------

/** Martin's chair terms, verbatim. Do not add figures or benefits. */
export const CHAIR_TERMS = [
  "Self-employed split up to 80% in the barber's favour (up to 80/20)",
  "Training / assessor opportunities too, which are salaried, with the training paid for",
  "CPD paid for",
  "Shareholding available once a career path is agreed",
] as const

export const TEMPLATE_VERSION = "barber-outreach/2"

export const CHANNELS = ["Instagram", "TikTok", "Facebook", "Email", "Phone", "In person", "Other"] as const
export type Channel = (typeof CHANNELS)[number]

export type Personalisation = {
  name: string
  workLiked: string
  shop: string | null
  channel: string
}

export const REQUIRED_PERSONALISATION: (keyof Personalisation)[] = ["name", "workLiked", "channel"]

export function missingPersonalisation(p: Partial<Personalisation>): (keyof Personalisation)[] {
  return REQUIRED_PERSONALISATION.filter((k) => !String(p[k] ?? "").trim())
}

export type RenderResult =
  | { ok: true; text: string; route: OutreachRoute }
  | { ok: false; missing: (keyof Personalisation)[]; reason: string; route: OutreachRoute | null }

/** Only the barber-chair wording has Martin's chair terms; other types have no approved wording yet. */
export const TEMPLATE_AVAILABLE_FOR: readonly CandidateType[] = ["barber-chair"]

export function renderOutreach(p: Partial<Personalisation>, type: CandidateType | null | undefined): RenderResult {
  const route = routeOutreach(type)
  if (!route) return { ok: false, missing: [], reason: "Candidate type not set — no sender mailbox chosen.", route: null }
  if (!TEMPLATE_AVAILABLE_FOR.includes(type as CandidateType)) {
    return {
      ok: false,
      missing: [],
      reason: `No Martin-approved wording yet for "${CANDIDATE_TYPE_LABEL[type as CandidateType]}" — the chair terms only cover barbers.`,
      route,
    }
  }
  const missing = missingPersonalisation(p)
  if (missing.length) return { ok: false, missing, reason: `Missing: ${missing.join(", ")}.`, route }
  const name = p.name!.trim()
  const work = p.workLiked!.trim()
  const channel = p.channel!.trim()
  const shop = (p.shop ?? "").trim()
  const shopClause = shop ? ` at ${shop}` : ""
  const text = [
    `Hi ${name},`,
    "",
    `I'm Martin, CEO of Less Than Zero Barbers. I came across your work${shopClause} on ${channel} — ${work} really stood out, so I wanted to get in touch directly.`,
    "",
    "We're looking for barbers to join us. What we offer:",
    ...CHAIR_TERMS.map((t) => `- ${t}`),
    "",
    "If you'd like to hear more, reply INTERESTED and Luke or Cosmin will set up a short call with you.",
    "If it's not for you, reply NOT INTERESTED and we won't chase you.",
    "",
    "Martin",
    "CEO, Less Than Zero Barbers",
  ].join("\n")
  return { ok: true, text, route }
}

// --- Reply handling ---------------------------------------------------------

/** INTERESTED -> Interested (call with Luke/Cosmin); NOT INTERESTED -> no chase. */
export function classifyReply(reply: string): "Interested" | "Not interested" | null {
  const t = reply.trim().toUpperCase().replace(/[^A-Z ]/g, " ").replace(/\s+/g, " ").trim()
  if (/\bNOT INTERESTED\b/.test(t)) return "Not interested"
  if (/\bINTERESTED\b/.test(t)) return "Interested"
  return null
}

// --- Approval gate -----------------------------------------------------------

export type Recipient = { candidateId: number; channel: string; handle: string; fromMailbox: string }

function normRecipient(r: Recipient): Recipient {
  return {
    candidateId: r.candidateId,
    channel: r.channel.trim(),
    handle: r.handle.trim().toLowerCase(),
    fromMailbox: r.fromMailbox.trim().toLowerCase(),
  }
}

/** sha256 over the exact recipient, From mailbox and exact text (text is byte-exact, not trimmed). */
export function approvalHash(r: Recipient, text: string): string {
  const n = normRecipient(r)
  const canonical = JSON.stringify({ c: n.candidateId, ch: n.channel, h: n.handle, f: n.fromMailbox, t: text, v: TEMPLATE_VERSION })
  return createHash("sha256").update(canonical, "utf8").digest("hex")
}

export type ApprovalRecord = {
  id: number
  candidateId: number
  channel: string
  handle: string
  fromMailbox: string
  text: string
  hash: string
  approvedByEmail: string
  approvedAt: string
  revokedAt: string | null
  sentAt: string | null
}

export type SendCheck = { ok: true; approvalId: number } | { ok: false; reason: string }

/**
 * Whether a message may be marked sent. Requires an unrevoked, unused approval
 * by Martin whose hash matches this exact recipient + text, and a candidate who
 * is still chaseable.
 */
export function canMarkSent(args: {
  approval: ApprovalRecord | null
  recipient: Recipient
  text: string
  stage: PipelineStage
  candidateType: CandidateType | null
}): SendCheck {
  const { approval, recipient, text, stage, candidateType } = args
  if (!isChaseable(stage)) return { ok: false, reason: `Candidate is ${stage} — no message may be sent.` }
  if (!recipient.handle.trim()) return { ok: false, reason: "No handle/contact for this candidate." }
  const route = routeOutreach(candidateType)
  if (!route) return { ok: false, reason: "Candidate type not set — no sender mailbox." }
  if (recipient.fromMailbox.trim().toLowerCase() !== route.fromAddress) {
    return { ok: false, reason: `Must send from ${route.fromAddress} for this candidate type.` }
  }
  if (!approval) return { ok: false, reason: "Martin has not approved this message." }
  if (!isApprover(approval.approvedByEmail)) return { ok: false, reason: "Approval is not from Martin." }
  if (approval.revokedAt) return { ok: false, reason: "Approval was revoked." }
  if (approval.sentAt) return { ok: false, reason: "This approval has already been used for a send." }
  if (approval.candidateId !== recipient.candidateId) return { ok: false, reason: "Approval is for a different candidate." }
  const expected = approvalHash(recipient, text)
  if (approval.hash !== expected) {
    return { ok: false, reason: "Recipient, sender mailbox or text changed since Martin approved it — re-approval needed." }
  }
  if (
    approvalHash(
      { candidateId: approval.candidateId, channel: approval.channel, handle: approval.handle, fromMailbox: approval.fromMailbox },
      approval.text,
    ) !== approval.hash
  ) {
    return { ok: false, reason: "Stored approval record does not match its own hash." }
  }
  return { ok: true, approvalId: approval.id }
}

// --- Hired -> onboarding -----------------------------------------------------

export const EMPLOYMENT_TYPES = ["self-employed-split", "salaried-training-assessor"] as const
export type EmploymentType = (typeof EMPLOYMENT_TYPES)[number]

export const EMPLOYMENT_TYPE_LABEL: Record<EmploymentType, string> = {
  "self-employed-split": "Self-employed (split up to 80/20 in the barber's favour)",
  "salaried-training-assessor": "Salaried training / assessor (training paid for)",
}

export const MAX_BARBER_SPLIT_PCT = 80

export type HireDetails = {
  jobRole: string | null
  siteId: number | null
  managerUserId: string | null
  email: string | null
  emergencyContactName: string | null
  emergencyContactPhone: string | null
  startDate: string | null
  employmentType: EmploymentType | null
  barberSplitPct: number | null
  careerPath: string | null
}

export const HIRE_FIELD_LABEL: Record<keyof HireDetails, string> = {
  jobRole: "Job role",
  siteId: "Site",
  managerUserId: "Manager",
  email: "Email",
  emergencyContactName: "Emergency contact name",
  emergencyContactPhone: "Emergency contact phone",
  startDate: "Start date",
  employmentType: "Employment type",
  barberSplitPct: "Barber split %",
  careerPath: "Career path",
}

/** Required before a personnel record can be created at all (barbers.site_id is NOT NULL). */
export const CREATE_REQUIRED: (keyof HireDetails)[] = ["siteId", "jobRole", "startDate", "employmentType"]

const blank = (v: unknown) => v === null || v === undefined || (typeof v === "string" && !v.trim())

/** Every field still missing. Never filled with a default. */
export function missingHireFields(d: HireDetails): (keyof HireDetails)[] {
  const keys: (keyof HireDetails)[] = [
    "jobRole",
    "siteId",
    "managerUserId",
    "email",
    "emergencyContactName",
    "emergencyContactPhone",
    "startDate",
    "employmentType",
    "careerPath",
  ]
  const missing = keys.filter((k) => blank(d[k]))
  if (d.employmentType === "self-employed-split" && blank(d.barberSplitPct)) missing.push("barberSplitPct")
  return missing
}

export function hireDetailErrors(d: HireDetails): string[] {
  const errs: string[] = []
  if (d.startDate && !/^\d{4}-\d{2}-\d{2}$/.test(d.startDate)) errs.push("Start date must be YYYY-MM-DD.")
  if (d.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email)) errs.push("Email is not valid.")
  if (d.barberSplitPct !== null && d.barberSplitPct !== undefined) {
    if (d.employmentType !== "self-employed-split") errs.push("A barber split only applies to self-employed.")
    else if (!Number.isFinite(d.barberSplitPct) || d.barberSplitPct <= 0 || d.barberSplitPct > MAX_BARBER_SPLIT_PCT) {
      errs.push(`Barber split must be above 0 and at most ${MAX_BARBER_SPLIT_PCT}% (chair terms: up to 80/20).`)
    }
  }
  return errs
}

export type OnboardingPlan =
  | { ok: false; reason: string; missing: (keyof HireDetails)[]; errors: string[] }
  | {
      ok: true
      barber: {
        name: string
        siteId: number
        role: string
        managerUserId: string | null
        startDate: string
        emergencyContactName: string | null
        emergencyContactPhone: string | null
        barberPct: number | null
        isApprentice: false
        active: false
      }
      missing: (keyof HireDetails)[]
    }

/**
 * Plan the personnel record for a hired candidate. Creates nothing; the store
 * writes it. The record starts inactive (onboarding) so it never appears on a
 * roster before HR activates it.
 */
export function planOnboarding(candidateName: string, stage: PipelineStage, d: HireDetails): OnboardingPlan {
  const missing = missingHireFields(d)
  const errors = hireDetailErrors(d)
  if (stage !== "Hired") return { ok: false, reason: "Candidate is not Hired.", missing, errors }
  if (errors.length) return { ok: false, reason: "Fix the invalid fields first.", missing, errors }
  const blocking = CREATE_REQUIRED.filter((k) => missing.includes(k))
  if (blocking.length) {
    return {
      ok: false,
      reason: `Cannot create the personnel record without: ${blocking.map((k) => HIRE_FIELD_LABEL[k]).join(", ")}.`,
      missing,
      errors,
    }
  }
  return {
    ok: true,
    barber: {
      name: candidateName.trim(),
      siteId: d.siteId!,
      role: d.jobRole!.trim(),
      managerUserId: d.managerUserId,
      startDate: d.startDate!,
      emergencyContactName: d.emergencyContactName,
      emergencyContactPhone: d.emergencyContactPhone,
      barberPct: d.employmentType === "self-employed-split" ? d.barberSplitPct : null,
      isApprentice: false,
      active: false,
    },
    missing,
  }
}

// --- Loading crawl candidates (plan only) -----------------------------------

export type CrawlCandidate = {
  name: string
  handle: string | null
  channel: string | null
  location: string | null
  sourceCrawlDate: string
  workLiked: string | null
  shop: string | null
  candidateType?: CandidateType | null
  notes?: string | null
}

export type LoadPlanRow = {
  name: string
  action: "insert" | "skip-duplicate"
  stage: PipelineStage
  candidateType: CandidateType | null
  route: OutreachRoute | null
  missing: string[]
  sendable: boolean
}

const crawl21Dec = (c: Omit<CrawlCandidate, "sourceCrawlDate">): CrawlCandidate => ({ ...c, sourceCrawlDate: "2026-12-21" })

/** 21 Dec shop crawl. No type, handle, channel or work liked was supplied, so none is set. */
export const CRAWL_21_DEC_SHOPS: CrawlCandidate[] = ["Rowan Stancer", "Sam's Mobile", "Trimz by Kenzo"].map((name) =>
  crawl21Dec({ name, handle: null, channel: null, location: null, workLiked: null, shop: null }),
)

/**
 * 21 Dec training-prospects crawl trainees, typed by Martin as barber chair/job
 * candidates (HR mailbox). Only the details Martin supplied are set; channel and
 * specific work liked were not given and are flagged, never assumed.
 */
export const CRAWL_21_DEC_TRAINEES: CrawlCandidate[] = [
  crawl21Dec({ name: "Brogan", handle: "@cutsbybrogan", channel: null, location: "Sheffield", workLiked: null, shop: "BAM'S", candidateType: "barber-chair", notes: null }),
  crawl21Dec({ name: "Mat", handle: "@cutsby_mat", channel: null, location: "Sheffield", workLiked: null, shop: "Mad Franks", candidateType: "barber-chair", notes: null }),
  crawl21Dec({ name: "Adam Sharples", handle: null, channel: null, location: "Kelham Island", workLiked: null, shop: null, candidateType: "barber-chair", notes: "Kelham Island trainee" }),
  crawl21Dec({ name: "Marc Marples", handle: "@marcmarples_antidote", channel: null, location: "Sheffield", workLiked: null, shop: "Antidote", candidateType: "barber-chair", notes: null }),
  crawl21Dec({ name: "Jacob Heald", handle: null, channel: null, location: "Beighton", workLiked: null, shop: null, candidateType: "barber-chair", notes: "Newly qualified" }),
]

/**
 * Plan loading crawl results into the pipeline. Duplicates (same normalised
 * name or handle as an existing candidate) are skipped. Every loaded row
 * starts at Connected with no message, no approval and no owner chosen for it.
 */
export function planCrawlLoad(
  crawl: CrawlCandidate[],
  existing: { name: string; handle: string | null }[],
): LoadPlanRow[] {
  const norm = (s: string | null) => (s ?? "").trim().toLowerCase().replace(/\s+/g, " ")
  const names = new Set(existing.map((e) => norm(e.name)))
  const handles = new Set(existing.map((e) => norm(e.handle)).filter(Boolean))
  return crawl.map((c) => {
    const dup = names.has(norm(c.name)) || (c.handle ? handles.has(norm(c.handle)) : false)
    const missing: string[] = []
    if (!c.handle) missing.push("handle")
    if (!c.channel) missing.push("channel")
    if (!c.location) missing.push("location")
    if (!c.workLiked) missing.push("specific work liked")
    const candidateType = isCandidateType(c.candidateType) ? c.candidateType : null
    if (!candidateType) missing.push("candidate type")
    names.add(norm(c.name))
    if (c.handle) handles.add(norm(c.handle))
    return {
      name: c.name,
      action: dup ? "skip-duplicate" : "insert",
      stage: "Connected",
      candidateType,
      route: routeOutreach(candidateType),
      missing,
      sendable: false,
    }
  })
}
