// Minimal text-only PDF writer (A4, Helvetica / Helvetica-Bold, WinAnsi).
// No dependency: the output is plain PDF 1.4 so it opens in any viewer.

export type PdfLine = { text: string; bold?: boolean; size?: number; gapBefore?: number }

const W = 595
const H = 842
const MARGIN = 50

const WIN_ANSI: Record<string, number> = { "£": 0xa3, "—": 0x97, "–": 0x96, "’": 0x92, "‘": 0x91, "“": 0x93, "”": 0x94, "·": 0xb7, "•": 0x95, "é": 0xe9 }

/** Escape for a PDF literal string; output is pure ASCII (non-ASCII as octal). */
export function pdfEscape(s: string): string {
  let out = ""
  for (const ch of s) {
    if (ch === "\\" || ch === "(" || ch === ")") out += `\\${ch}`
    else {
      const code = ch.codePointAt(0) ?? 63
      if (code >= 32 && code < 127) out += ch
      else {
        const mapped = WIN_ANSI[ch] ?? (code >= 160 && code < 256 ? code : 63)
        out += `\\${mapped.toString(8).padStart(3, "0")}`
      }
    }
  }
  return out
}

function wrap(text: string, size: number): string[] {
  const max = Math.max(20, Math.floor((W - 2 * MARGIN) / (size * 0.5)))
  const words = text.split(/ +/)
  const lines: string[] = []
  let cur = ""
  for (const w of words) {
    if (!cur) cur = w
    else if ((cur + " " + w).length <= max) cur += " " + w
    else {
      lines.push(cur)
      cur = w
    }
  }
  lines.push(cur)
  return lines
}

export function buildTextPdf(lines: readonly PdfLine[], title = "Document"): Uint8Array {
  const pages: string[][] = [[]]
  let y = H - MARGIN
  for (const l of lines) {
    const size = l.size ?? 10.5
    y -= l.gapBefore ?? 0
    for (const part of wrap(l.text, size)) {
      const lh = size * 1.45
      if (y - lh < MARGIN) {
        pages.push([])
        y = H - MARGIN
      }
      y -= lh
      pages[pages.length - 1].push(`BT /${l.bold ? "F2" : "F1"} ${size} Tf ${MARGIN} ${y.toFixed(2)} Td (${pdfEscape(part)}) Tj ET`)
    }
  }

  const objs: string[] = []
  const pageIds: number[] = []
  // 1 catalog, 2 pages, 3 F1, 4 F2, 5 info, then (page, content) pairs.
  objs[1] = "<< /Type /Catalog /Pages 2 0 R >>"
  objs[3] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"
  objs[4] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>"
  objs[5] = `<< /Title (${pdfEscape(title)}) /Producer (LTZ app) >>`
  let next = 6
  for (const p of pages) {
    const stream = p.join("\n")
    const pageId = next++
    const contentId = next++
    pageIds.push(pageId)
    objs[pageId] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentId} 0 R >>`
    objs[contentId] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`
  }
  objs[2] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>`

  let body = "%PDF-1.4\n"
  const offsets: number[] = []
  for (let id = 1; id < objs.length; id++) {
    offsets[id] = body.length
    body += `${id} 0 obj\n${objs[id]}\nendobj\n`
  }
  const xref = body.length
  body += `xref\n0 ${objs.length}\n0000000000 65535 f \n`
  for (let id = 1; id < objs.length; id++) body += `${String(offsets[id]).padStart(10, "0")} 00000 n \n`
  body += `trailer\n<< /Size ${objs.length} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return new TextEncoder().encode(body)
}
