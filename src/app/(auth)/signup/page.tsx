import type { Metadata } from "next";
import { SignupForm } from "./signup-form";
import { getOAuthProviders } from "@/lib/oauth-providers";

export const metadata: Metadata = { title: "Create your account" };

export default async function SignupPage() {
  const providers = await getOAuthProviders();
  return <SignupForm google={providers.login.google} />;
}
