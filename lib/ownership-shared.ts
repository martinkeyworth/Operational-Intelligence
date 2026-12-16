// Stage 9 ownership + approval rules. Pure, client-safe, tested.
// HR = Martin, Cosmin, Luke (owners + HR lead). Cosmin = COO. Mario = customer loop.

import { COO_EMAIL } from "./access-types"
import { isHrUser, type RuleUser } from "./access-rules"

export const CUSTOMER_LOOP_OWNER_EMAIL = "mario@lessthanzerobarbers.com"
export const HR_NAMES = "Martin, Cosmin or Luke"

const emailOf = (u: { email?: string | null }) => (u.email ?? "").trim().toLowerCase()

export const isHr = (u: RuleUser) => isHrUser(u)
export const isCoo = (u: RuleUser) => emailOf(u) === COO_EMAIL
export const isCustomerLoopOwner = (u: RuleUser) => emailOf(u) === CUSTOMER_LOOP_OWNER_EMAIL

/** The automation hub: HR, the COO and the customer-loop owner. */
export const canSeeAutomationHub = (u: RuleUser) => isHr(u) || isCoo(u) || isCustomerLoopOwner(u)

/**
 * HR approval with the four-eyes rule: an approver must be HR and must not be
 * the person who asked for the change. There are three HR approvers, so a
 * second approver always exists; there is no single-approver exception.
 */
export function approvalBlock(approver: RuleUser, requesterUserId: string | null | undefined): string | null {
  if (!isHr(approver)) return `Only HR (${HR_NAMES}) can approve this.`
  if (requesterUserId && approver.id === requesterUserId) {
    return "You can't approve your own change. Another HR approver must approve it."
  }
  return null
}

export const canReviewSiteStandards = (u: RuleUser) => isHr(u) || isCoo(u)
export const canViewCadenceProof = (u: RuleUser) => isHr(u) || isCoo(u)
export const canAttestCadence = (u: RuleUser) => isCoo(u)
export const canSeeCustomerLoop = (u: RuleUser) => isCustomerLoopOwner(u) || isHr(u) || isCoo(u)
/** Mario owns the loop; HR can log on his behalf so nothing is lost when he's away. */
export const canEditCustomerLoop = (u: RuleUser) => isCustomerLoopOwner(u) || isHr(u)
export const canSeePeopleRhythm = (u: RuleUser) => isHr(u) || isCoo(u)
export const canSeeExceptions = (u: RuleUser) => isHr(u) || isCoo(u) || isCustomerLoopOwner(u)
