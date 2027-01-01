import { NextResponse } from "next/server";
import type { EmailOtpType } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";

// Handles email confirmation and password-recovery links (PKCE `code` or `token_hash`).
export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const tokenHash = url.searchParams.get("token_hash");
  const type = url.searchParams.get("type") as EmailOtpType | null;
  const nextParam = url.searchParams.get("next") ?? "/dashboard";
  const next = nextParam.startsWith("/") && !nextParam.startsWith("//") ? nextParam : "/dashboard";
  const supabase = await createClient();

  let error: string | null = null;
  if (code) {
    const r = await supabase.auth.exchangeCodeForSession(code);
    error = r.error?.message ?? null;
  } else if (tokenHash && type) {
    const r = await supabase.auth.verifyOtp({ type, token_hash: tokenHash });
    error = r.error?.message ?? null;
  } else {
    error = url.searchParams.get("error_description") ?? "Missing code";
  }

  if (error) {
    return NextResponse.redirect(new URL(`/login?error=${encodeURIComponent("That link is invalid or has expired. " + error)}`, url.origin));
  }
  return NextResponse.redirect(new URL(type === "recovery" ? "/auth/update-password" : next, url.origin));
}
