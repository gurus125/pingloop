import { redirect } from "next/navigation";
import { createClient as createServerSupabase } from "./supabase/server";
import { createClient as createPlainClient } from "@supabase/supabase-js";
import { env } from "./env";
import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { HttpError } from "./data/followups";

export interface SessionUser {
  id: string;
  email: string | null;
}

/** For Server Components / pages. Redirects to /login when signed out. */
export async function requireUser(): Promise<SessionUser> {
  const supabase = await createServerSupabase();
  const { data } = await supabase.auth.getClaims();
  const claims = data?.claims;
  if (!claims?.sub) redirect("/login");
  return { id: claims.sub, email: (claims.email as string) ?? null };
}

export async function getOptionalUser(): Promise<SessionUser | null> {
  const supabase = await createServerSupabase();
  const { data } = await supabase.auth.getClaims();
  const claims = data?.claims;
  return claims?.sub ? { id: claims.sub, email: (claims.email as string) ?? null } : null;
}

/**
 * For Route Handlers. Accepts the Supabase session cookie (web + Capacitor WebView)
 * or `Authorization: Bearer <access_token>` (native / scripts).
 */
export async function requireApiUser(req: Request): Promise<SessionUser> {
  const auth = req.headers.get("authorization");
  if (auth?.toLowerCase().startsWith("bearer ")) {
    const token = auth.slice(7).trim();
    const client = createPlainClient(env.supabaseUrl, env.supabaseAnonKey, { auth: { persistSession: false } });
    const { data, error } = await client.auth.getUser(token);
    if (error || !data.user) throw new HttpError(401, "Invalid or expired token");
    return { id: data.user.id, email: data.user.email ?? null };
  }
  const supabase = await createServerSupabase();
  const { data } = await supabase.auth.getClaims();
  const claims = data?.claims;
  if (!claims?.sub) throw new HttpError(401, "Not signed in");
  return { id: claims.sub, email: (claims.email as string) ?? null };
}

/** Wrap a route handler with consistent JSON error handling. */
export function apiHandler<Ctx>(fn: (req: Request, ctx: Ctx) => Promise<Response>) {
  return async (req: Request, ctx: Ctx): Promise<Response> => {
    try {
      return await fn(req, ctx);
    } catch (e) {
      if (e instanceof HttpError) return NextResponse.json({ error: e.message, details: e.details }, { status: e.status });
      if (e instanceof ZodError) {
        const fieldErrors: Record<string, string> = {};
        for (const issue of e.issues) {
          const key = issue.path.join(".") || "_";
          if (!fieldErrors[key]) fieldErrors[key] = issue.message;
        }
        return NextResponse.json({ error: Object.values(fieldErrors)[0] ?? "Invalid input", fieldErrors }, { status: 422 });
      }
      if (e instanceof SyntaxError) return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
      console.error("[api] unhandled error", e);
      return NextResponse.json({ error: "Something went wrong" }, { status: 500 });
    }
  };
}
