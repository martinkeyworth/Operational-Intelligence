// Martin's ruling (23 Dec 2026): chases, briefings and notifications go out as
// HR, never as Martin. lessthanzerobarbers.com is not verified in Resend, so
// the sending address stays on the verified theltzgroup.com domain with the
// display name "LTZ HR"; replies route to the real HR mailbox.

export const HR_SENDER_NAME = "LTZ HR"
export const HR_SENDER_ADDRESS = "noreply@theltzgroup.com"
export const HR_FROM = `${HR_SENDER_NAME} <${HR_SENDER_ADDRESS}>`
export const HR_REPLY_TO = "hr@lessthanzerobarbers.com"

const MARTIN_ADDRESS = "martin@lessthanzerobarbers.com"

function addressOf(raw: string): string | null {
  const m = raw.match(/[^\s<>@"]+@[^\s<>@"]+\.[^\s<>@"]+/)
  return m ? m[0].toLowerCase() : null
}

function displayNameOf(raw: string): string {
  const addr = raw.match(/[^\s<>@"]+@[^\s<>@"]+\.[^\s<>@"]+/)
  const head = addr ? raw.slice(0, raw.indexOf(addr[0])) : raw
  return head.replace(/[<>"']/g, "").trim()
}

/** True when a From header would present Martin as the sender. */
export function isMartinSender(from: string | null | undefined): boolean {
  if (!from) return false
  if (addressOf(from) === MARTIN_ADDRESS) return true
  return /\bmartin\b|wallis-keyworth/i.test(displayNameOf(from))
}

export function isMartinReplyTo(addr: string | null | undefined): boolean {
  return (addr ?? "").trim().toLowerCase() === MARTIN_ADDRESS
}

/**
 * Rewrites a send so Martin is never its From name/address or Reply-To.
 * `ceoOwned` sends (his own board/CEO items) are left exactly as given.
 */
export function applyHrSenderRule(input: {
  from?: string
  replyTo: string[]
  ceoOwned?: boolean
}): { from?: string; replyTo: string[]; rewritten: boolean } {
  if (input.ceoOwned) return { from: input.from, replyTo: input.replyTo, rewritten: false }
  const fromIsMartin = isMartinSender(input.from)
  const hadMartinReply = input.replyTo.some(isMartinReplyTo)
  if (!fromIsMartin && !hadMartinReply) return { from: input.from, replyTo: input.replyTo, rewritten: false }
  const replyTo = input.replyTo.filter((r) => !isMartinReplyTo(r))
  if (!replyTo.includes(HR_REPLY_TO)) replyTo.push(HR_REPLY_TO)
  return { from: fromIsMartin ? HR_FROM : input.from, replyTo, rewritten: true }
}
