import { type NextRequest, NextResponse } from "next/server"
import { get } from "@vercel/blob"
import { getAccessUser } from "@/lib/access"
import { canViewUploadFile } from "@/lib/content-upload-shared"
import { getUpload } from "@/lib/content-upload"

export const dynamic = "force-dynamic"

/** Streams a private upload to a signed-in leader, or to the person who uploaded it. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await getAccessUser()
  if (!user) return new NextResponse("Unauthorized", { status: 401 })

  const id = Number((await params).id)
  if (!Number.isInteger(id) || id <= 0) return new NextResponse("Not found", { status: 404 })
  const upload = await getUpload(id)
  if (!upload || !canViewUploadFile(user, upload)) return new NextResponse("Not found", { status: 404 })

  try {
    const result = await get(upload.blobPathname, {
      access: "private",
      ifNoneMatch: request.headers.get("if-none-match") ?? undefined,
    })
    if (!result) return new NextResponse("Not found", { status: 404 })
    if (result.statusCode === 304) {
      return new NextResponse(null, {
        status: 304,
        headers: { ETag: result.blob.etag, "Cache-Control": "private, no-cache" },
      })
    }
    const headers = new Headers({
      "Content-Type": result.blob.contentType,
      "X-Content-Type-Options": "nosniff",
      ETag: result.blob.etag,
      "Cache-Control": "private, no-cache",
      "Content-Security-Policy": "sandbox; default-src 'none'",
    })
    const safeName = upload.fileName.replace(/[^a-zA-Z0-9._-]/g, "_")
    headers.set(
      "Content-Disposition",
      `${request.nextUrl.searchParams.get("download") === "1" ? "attachment" : "inline"}; filename="${safeName}"`,
    )
    return new NextResponse(result.stream, { headers })
  } catch (e) {
    console.error("[content-upload] serve failed", e)
    return new NextResponse("Failed to load file", { status: 500 })
  }
}
