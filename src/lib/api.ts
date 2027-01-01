import "server-only";
import { cache } from "react";
import { cookies, headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import type { Profile } from "@shared/types";
import { sessionCookieName } from "@shared/cookie";

const BACKEND = (process.env.BACKEND_URL ?? "http://127.0.0.1:4000").replace(/\/$/, "");
const SESSION_COOKIE = sessionCookieName();
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

/** JSON reviver: ISO timestamps → Date, so server components work with real dates. */
function revive(_key: string, value: unknown) {
  return typeof value === "string" && ISO.test(value) ? new Date(value) : value;
}

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/**
 * Server-side call to the PingLoop API on behalf of the signed-in user.
 * 401 → redirect to /login, 404 → notFound() (unless `allow404`).
 */
export async function api<T>(path: string, init: RequestInit & { allow404?: boolean } = {}): Promise<T> {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  const h = await headers();
  let res: Response;
  try {
    res = await fetch(`${BACKEND}${path}`, {
      ...init,
      cache: "no-store",
      headers: {
        ...(init.headers ?? {}),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        "x-forwarded-for": h.get("x-forwarded-for") ?? "",
        ...(init.body ? { "content-type": "application/json" } : {}),
      },
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    // Network error / timeout talking to the API → the friendly error screen (app)/error.tsx.
    throw new ApiError(503, "PingLoop's server can't be reached right now. Your follow-ups keep running — try again in a moment.");
  }
  if (res.status === 401) redirect("/auth/signout");
  if (res.status === 404 && !init.allow404) notFound();
  const text = await res.text();
  const json = text ? JSON.parse(text, revive) : null;
  if (!res.ok) throw new ApiError(res.status, json?.error ?? `API ${res.status}`);
  return json as T;
}

export interface Me {
  user: { id: string; email: string; email_verified_at: Date | null; created_at: Date };
  profile: Profile;
}

/** Current user (deduplicated per request). Redirects to /login when signed out. */
export const requireUser = cache(async (): Promise<Me> => api<Me>("/api/auth/me"));
