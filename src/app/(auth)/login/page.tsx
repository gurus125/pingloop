import type { Metadata } from "next";
import { LoginForm } from "./login-form";
import { getOAuthProviders } from "@/lib/oauth-providers";

export const metadata: Metadata = { title: "Sign in" };

// Query params are read on the server and passed down, so the form renders in the first
// HTML chunk (no Suspense boundary → faster Largest Contentful Paint).
export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const [sp, providers] = await Promise.all([searchParams, getOAuthProviders()]);
  return (
    <LoginForm
      next={typeof sp.next === "string" ? sp.next : null}
      initialError={typeof sp.error === "string" ? sp.error : null}
      initialChallenge={typeof sp.mfa === "string" ? sp.mfa : null}
      google={providers.login.google}
    />
  );
}
