// Item 9: weekly site standards photo evidence. Pure, client-safe, tested.

export const MAX_PHOTO_BYTES = 5 * 1024 * 1024
export const MAX_PHOTOS_PER_WEEK = 12
export const PHOTO_MIMES = ["image/jpeg", "image/png", "image/webp", "image/heic"] as const

/** Sniff the real type from the bytes: never trust the browser's declared type. */
export function sniffImage(b: Uint8Array): (typeof PHOTO_MIMES)[number] | null {
  if (b.length < 12) return null
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg"
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png"
  const ascii = (s: number, e: number) => String.fromCharCode(...b.slice(s, e))
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp"
  if (ascii(4, 8) === "ftyp" && /hei[cs]|mif1|msf1/.test(ascii(8, 12))) return "image/heic"
  return null
}

export type SiteViewer = { isHr: boolean; isCoo: boolean; managedSiteIds: number[] }

/** Photos: HR, the COO, or the site manager of THAT site. Nobody else. */
export const canViewSitePhotos = (v: SiteViewer, siteId: number) => v.isHr || v.isCoo || v.managedSiteIds.includes(siteId)
export const canUploadSitePhotos = (v: SiteViewer, siteId: number) => v.managedSiteIds.includes(siteId) || v.isHr

export type WeekState = "missing" | "late" | "submitted" | "accepted" | "rejected"

/**
 * Submission is due by the Monday after week ending. Needs the existing
 * standards checklist AND at least one photo.
 */
export function weekState(input: {
  weekEnding: string
  checkSubmittedAt: string | null
  photoCount: number
  review: { status: "accepted" | "rejected" } | null
  today: string
}): WeekState {
  if (input.review) return input.review.status
  const submitted = !!input.checkSubmittedAt && input.photoCount > 0
  if (submitted) return "submitted"
  const due = new Date(`${input.weekEnding}T12:00:00Z`)
  due.setUTCDate(due.getUTCDate() + 2)
  return input.today > due.toISOString().slice(0, 10) ? "late" : "missing"
}

export function reviewBlock(input: {
  reviewer: { isHr: boolean; isCoo: boolean; managedSiteIds: number[] }
  siteId: number
  status: string
  reason: string
  state: WeekState
}): string | null {
  if (!(input.reviewer.isHr || input.reviewer.isCoo)) return "Only Cosmin (COO) or HR can review site standards."
  if (input.reviewer.managedSiteIds.includes(input.siteId) && !input.reviewer.isHr) {
    return "You can't review your own site's submission."
  }
  if (input.state !== "submitted") return "There's no submission waiting for review."
  if (input.status !== "accepted" && input.status !== "rejected") return "Choose accept or reject."
  if (input.status === "rejected" && input.reason.trim().length < 5) return "Give a reason for rejecting (at least 5 characters)."
  return null
}
