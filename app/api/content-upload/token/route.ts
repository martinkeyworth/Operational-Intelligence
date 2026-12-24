import { NextResponse } from "next/server"
import { handleUpload, type HandleUploadBody } from "@vercel/blob/client"
import { getAccessUser } from "@/lib/access"
import { auth } from "@/lib/auth"
import {
  ALLOWED_CONTENT_TYPES,
  MAX_CONTENT_FILE_BYTES,
  isOwnedPathname,
  originAllowed,
} from "@/lib/content-upload-shared"
import { contentWriteBlock, ownerPrefixForUser } from "@/lib/content-upload"

export const dynamic = "force-dynamic"

/**
 * Issues short-lived client-upload tokens so phones can send originals
 * straight to the private Blob store (beyond the 4.5 MB function body limit).
 * Each token only allows writing under the signed-in uploader's own prefix.
 */
export async function POST(request: Request) {
  let body: HandleUploadBody
  try {
    body = (await request.json()) as HandleUploadBody
  } catch {
    return NextResponse.json({ error: "Bad request" }, { status: 400 })
  }

  // The completion callback comes from Vercel Blob itself and is signature-checked by handleUpload.
  if (body.type === "blob.generate-client-token") {
    const user = await getAccessUser()
    if (!user) return NextResponse.json({ error: "Sign in to upload." }, { status: 401 })
    const context = await auth.$context
    const trusted = [...context.trustedOrigins, ...(process.env.VERCEL_ENV !== "production" ? ["https://*.v0.build"] : [])]
    if (!originAllowed(request.headers.get("origin"), trusted))
      return NextResponse.json({ error: "Forbidden" }, { status: 403 })
    const block = await contentWriteBlock()
    if (block) return NextResponse.json({ error: block }, { status: 503 })
  }

  try {
    const result = await handleUpload({
      body,
      request,
      onBeforeGenerateToken: async (pathname) => {
        const user = await getAccessUser()
        if (!user) throw new Error("Sign in to upload.")
        if (!isOwnedPathname(ownerPrefixForUser(user.id), pathname)) throw new Error("Not allowed.")
        return {
          allowedContentTypes: [...ALLOWED_CONTENT_TYPES],
          maximumSizeInBytes: MAX_CONTENT_FILE_BYTES,
          addRandomSuffix: true,
          allowOverwrite: false,
          validUntil: Date.now() + 60 * 60 * 1000,
          tokenPayload: JSON.stringify({ userId: user.id }),
        }
      },
      // The app records the upload itself (recordContentUploads) so nothing is needed here.
      onUploadCompleted: async () => {},
    })
    return NextResponse.json(result)
  } catch (e) {
    const message = e instanceof Error ? e.message : "Upload failed"
    return NextResponse.json({ error: message }, { status: 400 })
  }
}
