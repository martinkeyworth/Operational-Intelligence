import Link from "next/link"
import { redirect } from "next/navigation"
import { headers } from "next/headers"
import { auth } from "@/lib/auth"
import { AuthBrand } from "@/components/auth-form"
import { Card } from "@/components/ui/card"
import { SIGN_UP_CLOSED_MESSAGE } from "@/lib/auth/first-run-shared"

export default async function SignUpPage() {
  const session = await auth.api.getSession({ headers: await headers() })
  if (session?.user) redirect("/")
  return (
    <main className="min-h-svh bg-background flex items-center justify-center px-4">
      <div className="w-full max-w-sm">
        <AuthBrand />
        <Card className="w-full p-6">
          <h1 className="text-xl font-semibold tracking-tight text-foreground">Accounts are by invite</h1>
          <p className="text-sm text-muted-foreground mt-2 leading-relaxed text-pretty">{SIGN_UP_CLOSED_MESSAGE}</p>
          <p className="text-sm text-muted-foreground mt-2 leading-relaxed">
            Already received an invite? Use the link in that email to choose your password.
          </p>
          <Link
            href="/sign-in"
            className="mt-6 inline-flex text-sm font-medium text-foreground underline-offset-4 hover:underline"
          >
            Go to sign in
          </Link>
        </Card>
      </div>
    </main>
  )
}
