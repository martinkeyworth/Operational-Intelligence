// Minimal PDF writer (A4, Helvetica / Helvetica-Bold, WinAnsi).
// No dependency beyond fflate (already in the app) for PNG decoding.
// The output is plain PDF 1.4 so it opens in any viewer.
//
// Lines are plain text by default, exactly as before. A line may also
// carry, all optional:
//   align / letterSpacing / color - centred or right-aligned text,
//     letter-spaced headings and coloured text;
//   rule - a filled horizontal rule (for example the gold rule on the
//     LTZ Group invoice template);
//   cells + fill - a table row. A black header row renders white text
//     on a black fill; other rows render on a plain background. The
//     last cell is right-aligned (amounts);
//   image - an embedded PNG or JPEG (the LTZ Group badge and the
//     all-brand strip on the invoice). Images are decoded to RGB and
//     re-encoded with FlateDecode + ASCII85Decode, so the finished PDF
//     stays ASCII-only and is safe to send as a text email attachment.

import { deflateSync, inflateSync } from "fflate"

export type PdfImage = { data: Uint8Array; mime: "image/png" | "image/jpeg" }

export type PdfLine = {
  text: string
  bold?: boolean
  size?: number
  gapBefore?: number
  align?: "left" | "center" | "right"
  letterSpacing?: number
  color?: [number, number, number]
  fill?: [number, number, number]
  rule?: { color: [number, number, number]; height?: number }
  cells?: string[]
  image?: PdfImage & { widthPt: number }
}

const W = 595
const H = 842
const MARGIN = 50
const CONTENT_W = W - 2 * MARGIN
// Table columns for invoice items: description | period / detail | amount.
const CELL_X = [MARGIN, MARGIN + 268, W - MARGIN]

const WIN_ANSI: Record<string, number> = {
  "£": 0xa3, "—": 0x97, "–": 0x96, "’": 0x92, "‘": 0x91,
  "“": 0x93, "”": 0x94, "·": 0xb7, "•": 0x95, "é": 0xe9,
}

export function pdfEscape(s: string): string {
  let out = ""
  for (const ch of s) {
    if (ch === "\\") out += "\\\\"
    else if (ch === "(") out += "\\("
    else if (ch === ")") out += "\\)"
    else if (ch.charCodeAt(0) < 128) out += ch
    else if (WIN_ANSI[ch] !== undefined) out += "\\" + WIN_ANSI[ch].toString(8).padStart(3, "0")
    else if (ch.charCodeAt(0) >= 160 && ch.charCodeAt(0) < 256) out += "\\" + ch.charCodeAt(0).toString(8).padStart(3, "0")
    else out += "?"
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

function textWidth(text: string, size: number, letterSpacing = 0): number {
  return text.length * size * 0.5 + Math.max(0, text.length - 1) * letterSpacing
}

function rgb(c: [number, number, number]): string {
  return `${c[0]} ${c[1]} ${c[2]} rg`
}

// ASCII85-encode bytes so image streams stay plain ASCII in the PDF.
function ascii85Encode(data: Uint8Array): string {
  let out = ""
  for (let i = 0; i < data.length; i += 4) {
    const n = Math.min(4, data.length - i)
    let value = 0
    for (let j = 0; j < 4; j++) value = value * 256 + (j < n ? data[i + j] : 0)
    if (n === 4 && value === 0) {
      out += "z"
      continue
    }
    const chars: string[] = []
    for (let j = 0; j < 5; j++) {
      chars.push(String.fromCharCode(33 + (value % 85)))
      value = Math.floor(value / 85)
    }
    chars.reverse()
    out += chars.slice(0, n + 1).join("")
  }
  return out + "~>"
}

function readU32BE(d: Uint8Array, o: number): number {
  return (d[o] * 0x1000000 + d[o + 1] * 0x10000 + d[o + 2] * 0x100 + d[o + 3]) >>> 0
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((n, p) => n + p.length, 0)
  const out = new Uint8Array(total)
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

type DecodedImage = { width: number; height: number; rgb?: Uint8Array; jpeg?: Uint8Array }

// Decode a PNG (8-bit, non-interlaced, colour types 0/2/3/4/6) to RGB,
// compositing any alpha channel on white. Returns null when the PNG
// cannot be decoded, so the caller can leave the image out rather
// than produce a broken PDF.
function decodePng(data: Uint8Array): DecodedImage | null {
  if (data.length < 8 || data[0] !== 0x89 || data[1] !== 0x50 || data[2] !== 0x4e || data[3] !== 0x47) return null
  let offset = 8
  let width = 0
  let height = 0
  let bitDepth = 0
  let colorType = 0
  let interlace = 0
  const idat: Uint8Array[] = []
  let palette: Uint8Array | null = null
  while (offset + 8 <= data.length) {
    const len = readU32BE(data, offset)
    const type = String.fromCharCode(data[offset + 4], data[offset + 5], data[offset + 6], data[offset + 7])
    const chunk = data.slice(offset + 8, offset + 8 + len)
    if (type === "IHDR") {
      width = readU32BE(chunk, 0)
      height = readU32BE(chunk, 4)
      bitDepth = chunk[8]
      colorType = chunk[9]
      interlace = chunk[12]
    } else if (type === "PLTE") {
      palette = chunk
    } else if (type === "IDAT") {
      idat.push(chunk)
    } else if (type === "IEND") {
      break
    }
    offset += 12 + len
  }
  if (!width || !height || bitDepth !== 8 || interlace !== 0) return null
  const channels = colorType === 0 ? 1 : colorType === 2 ? 3 : colorType === 3 ? 1 : colorType === 4 ? 2 : colorType === 6 ? 4 : 0
  if (!channels) return null
  let raw: Uint8Array
  try {
    raw = inflateSync(concatBytes(idat))
  } catch {
    return null
  }
  const stride = width * channels
  const out = new Uint8Array(width * height * channels)
  let prev = new Uint8Array(stride)
  for (let row = 0; row < height; row++) {
    const filter = raw[row * (stride + 1)]
    const src = raw.subarray(row * (stride + 1) + 1, (row + 1) * (stride + 1))
    const dst = out.subarray(row * stride, (row + 1) * stride)
    for (let i = 0; i < stride; i++) {
      const a = i >= channels ? dst[i - channels] : 0
      const b = prev[i]
      const c = i >= channels ? prev[i - channels] : 0
      let v = src[i]
      if (filter === 1) v = (v + a) & 0xff
      else if (filter === 2) v = (v + b) & 0xff
      else if (filter === 3) v = (v + ((a + b) >> 1)) & 0xff
      else if (filter === 4) {
        const p = a + b - c
        const pa = Math.abs(p - a)
        const pb = Math.abs(p - b)
        const pc = Math.abs(p - c)
        v = (v + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 0xff
      } else if (filter !== 0) {
        return null
      }
      dst[i] = v
    }
    prev = dst.slice()
  }
  const rgb = new Uint8Array(width * height * 3)
  for (let px = 0; px < width * height; px++) {
    const s = px * channels
    if (colorType === 2) {
      rgb[px * 3] = out[s]
      rgb[px * 3 + 1] = out[s + 1]
      rgb[px * 3 + 2] = out[s + 2]
    } else if (colorType === 6) {
      const a = out[s + 3] / 255
      rgb[px * 3] = Math.round(out[s] * a + 255 * (1 - a))
      rgb[px * 3 + 1] = Math.round(out[s + 1] * a + 255 * (1 - a))
      rgb[px * 3 + 2] = Math.round(out[s + 2] * a + 255 * (1 - a))
    } else if (colorType === 0) {
      rgb[px * 3] = out[s]
      rgb[px * 3 + 1] = out[s]
      rgb[px * 3 + 2] = out[s]
    } else if (colorType === 4) {
      const a = out[s + 1] / 255
      const g = Math.round(out[s] * a + 255 * (1 - a))
      rgb[px * 3] = g
      rgb[px * 3 + 1] = g
      rgb[px * 3 + 2] = g
    } else if (colorType === 3) {
      if (!palette) return null
      const idx = out[s] * 3
      rgb[px * 3] = palette[idx] ?? 0
      rgb[px * 3 + 1] = palette[idx + 1] ?? 0
      rgb[px * 3 + 2] = palette[idx + 2] ?? 0
    }
  }
  return { width, height, rgb }
}

// Read a JPEG's dimensions from its start-of-frame marker. The JPEG
// bytes are embedded as-is (DCTDecode), so no pixel decoding is needed.
function jpegDimensions(data: Uint8Array): { width: number; height: number } | null {
  if (data.length < 4 || data[0] !== 0xff || data[1] !== 0xd8) return null
  let offset = 2
  while (offset + 4 <= data.length) {
    if (data[offset] !== 0xff) return null
    const marker = data[offset + 1]
    if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      offset += 2
      continue
    }
    const len = data[offset + 2] * 256 + data[offset + 3]
    if (len < 2 || offset + 2 + len > data.length) return null
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      return { height: data[offset + 5] * 256 + data[offset + 6], width: data[offset + 7] * 256 + data[offset + 8] }
    }
    offset += 2 + len
  }
  return null
}

function decodeImage(img: PdfImage): DecodedImage | null {
  if (img.mime === "image/jpeg") {
    const dims = jpegDimensions(img.data)
    return dims ? { ...dims, jpeg: img.data } : null
  }
  return decodePng(img.data)
}

export function buildTextPdf(lines: readonly PdfLine[], title = "Document"): Uint8Array {
  const pages: string[][] = [[]]
  const imageObjs = new Map<PdfImage, { name: string; decoded: DecodedImage }>()
  let y = H - MARGIN
  const newPage = () => {
    pages.push([])
    y = H - MARGIN
  }
  const ops = (s: string) => pages[pages.length - 1].push(s)
  const drawText = (text: string, size: number, bold: boolean, x: number, baseline: number, color?: [number, number, number], letterSpacing = 0) => {
    const ls = letterSpacing ? ` ${letterSpacing} Tc` : ""
    ops(`BT /${bold ? "F2" : "F1"} ${size} Tf${ls} ${color ? rgb(color) : "0 0 0 rg"} ${x.toFixed(2)} ${baseline.toFixed(2)} Td (${pdfEscape(text)}) Tj ET`)
  }
  for (const l of lines) {
    const size = l.size ?? 10.5
    y -= l.gapBefore ?? 0
    if (l.rule) {
      const h = l.rule.height ?? 1
      if (y - 8 < MARGIN) newPage()
      ops(`${rgb(l.rule.color)} ${MARGIN} ${(y - h).toFixed(2)} ${CONTENT_W} ${h} re f 0 0 0 rg`)
      y -= 8
      continue
    }
    if (l.image) {
      let entry = imageObjs.get(l.image)
      if (!entry) {
        const decoded = decodeImage(l.image)
        if (!decoded) continue
        entry = { name: `Im${imageObjs.size + 1}`, decoded }
        imageObjs.set(l.image, entry)
      }
      const w = l.image.widthPt
      const h = (w * entry.decoded.height) / entry.decoded.width
      if (y - h < MARGIN) newPage()
      const x = l.align === "center" ? MARGIN + (CONTENT_W - w) / 2 : l.align === "right" ? W - MARGIN - w : MARGIN
      ops(`q ${w.toFixed(2)} 0 0 ${h.toFixed(2)} ${x.toFixed(2)} ${(y - h).toFixed(2)} cm /${entry.name} Do Q`)
      y -= h + 4
      continue
    }
    if (l.cells) {
      const rowH = size * 1.45 + 4
      if (y - rowH < MARGIN) newPage()
      const top = y
      if (l.fill) ops(`${rgb(l.fill)} ${MARGIN} ${(top - rowH).toFixed(2)} ${CONTENT_W} ${rowH.toFixed(2)} re f`)
      const textColor = (l.fill ? [1, 1, 1] : l.color) as [number, number, number] | undefined
      l.cells.slice(0, 3).forEach((cell, i) => {
        const isAmount = i === 2
        const cx = isAmount ? CELL_X[2] - textWidth(cell, size) - 4 : CELL_X[i] + (i === 0 ? 4 : 0)
        drawText(cell, size, !!l.bold, cx, top - rowH + 2 + size * 0.4, textColor)
      })
      y -= rowH
      continue
    }
    for (const part of wrap(l.text, size)) {
      const lh = size * 1.45
      if (y - lh < MARGIN) {
        newPage()
      }
      y -= lh
      const w = textWidth(part, size, l.letterSpacing ?? 0)
      const x = l.align === "center" ? MARGIN + (CONTENT_W - w) / 2 : l.align === "right" ? W - MARGIN - w : MARGIN
      drawText(part, size, !!l.bold, x, y, l.color, l.letterSpacing ?? 0)
    }
  }

  const objs: string[] = []
  const pageIds: number[] = []
  // 1 catalog, 2 pages, 3 F1, 4 F2, 5 info, 6.. images, then (page, content) pairs.
  objs[1] = "<< /Type /Catalog /Pages 2 0 R >>"
  objs[3] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"
  objs[4] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>"
  objs[5] = `<< /Title (${pdfEscape(title)}) /Producer (LTZ app) >>`
  let next = 6
  const imageEntries = [...imageObjs.values()]
  const imageIds = new Map<string, number>()
  for (const entry of imageEntries) {
    const id = next++
    imageIds.set(entry.name, id)
    const { decoded } = entry
    const stream = decoded.jpeg ? ascii85Encode(decoded.jpeg) : ascii85Encode(deflateSync(decoded.rgb!))
    const filter = decoded.jpeg ? "[/ASCII85Decode /DCTDecode]" : "[/ASCII85Decode /FlateDecode]"
    objs[id] = `<< /Type /XObject /Subtype /Image /Width ${decoded.width} /Height ${decoded.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter ${filter} /Length ${stream.length} >>\nstream\n${stream}\nendstream`
  }
  const xobject = imageEntries.length
    ? ` /XObject << ${imageEntries.map((e) => `/${e.name} ${imageIds.get(e.name)} 0 R`).join(" ")} >>`
    : ""
  for (const p of pages) {
    const stream = p.join("\n")
    const pageId = next++
    const contentId = next++
    pageIds.push(pageId)
    objs[pageId] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >>${xobject} >> /Contents ${contentId} 0 R >>`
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
