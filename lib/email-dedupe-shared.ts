/**
 * Daily dedupe for chases (Martin, 23 Dec 2026): a scheduled route must never
 * send the same chase twice in one UK day to the same person. "Same chase" =
 * same email kind + recipient + subject. Non-chase mail (board reports,
 * one-off notifications, password resets) is unaffected.
 */
export function isDailyDedupeKind(kind: string): boolean {
  const k = kind.toLowerCase()
  return (
    k.startsWith("hr_") ||
    k.startsWith("cpd-") ||
    k.startsWith("decision") ||
    k.includes("chase") ||
    k.includes("reminder") ||
    k.includes("escalation")
  )
}

export type SentToday = { kind: string; recipient: string; subject: string; status: string; londonDate: string }

export function isDuplicateToday(
  send: { kind: string; recipient: string; subject: string },
  todayLondon: string,
  log: SentToday[],
): boolean {
  if (!isDailyDedupeKind(send.kind)) return false
  return log.some(
    (r) =>
      r.status === "sent" &&
      r.londonDate === todayLondon &&
      r.kind === send.kind &&
      r.recipient.toLowerCase() === send.recipient.toLowerCase() &&
      r.subject === send.subject,
  )
}
