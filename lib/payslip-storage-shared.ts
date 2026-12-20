/**
 * Payslip PDF storage selection. Postgres bytea stays the source of truth.
 * A private Vercel Blob copy is only ever read when PAYSLIP_BLOB_STORAGE=on AND
 * Blob is configured AND the row has a Blob pathname. Off by default.
 *
 * Selection always happens AFTER the existing permission check in
 * getPayslipPdf, so who can open a payslip never depends on where it's stored.
 */

export const PAYSLIP_BLOB_FLAG = "PAYSLIP_BLOB_STORAGE"

export function payslipBlobEnabled(env: Record<string, string | undefined>): boolean {
  return env[PAYSLIP_BLOB_FLAG] === "on"
}

export type PdfSource = { kind: "bytea" } | { kind: "blob"; pathname: string } | { kind: "none" }

export function choosePdfSource(opts: {
  blobEnabled: boolean
  blobConfigured: boolean
  blobPathname: string | null
  hasBytea: boolean
}): PdfSource {
  if (opts.blobEnabled && opts.blobConfigured && opts.blobPathname) return { kind: "blob", pathname: opts.blobPathname }
  if (opts.hasBytea) return { kind: "bytea" }
  return { kind: "none" }
}

/** Private, non-guessable-by-listing path. Access is still only via /api/payslips/[id]. */
export function blobPathFor(barberId: number, payslipId: number): string {
  return `payslips/${barberId}/${payslipId}.pdf`
}

export type BlobReadiness = { ready: boolean; missing: string[] }

export function blobReadiness(opts: {
  env: Record<string, string | undefined>
  packageInstalled: boolean
  pointerColumnPresent: boolean
}): BlobReadiness {
  const missing: string[] = []
  if (!opts.env.BLOB_READ_WRITE_TOKEN) missing.push("A private Vercel Blob store connected to the project (provides BLOB_READ_WRITE_TOKEN)")
  if (!opts.packageInstalled) missing.push("The @vercel/blob package")
  if (!opts.pointerColumnPresent) missing.push("apprentice_payslips.pdf_blob_pathname (scripts/stage-c-ledgers.sql)")
  if (!payslipBlobEnabled(opts.env)) missing.push(`${PAYSLIP_BLOB_FLAG}=on (deliberately off)`)
  return { ready: missing.length === 0, missing }
}
