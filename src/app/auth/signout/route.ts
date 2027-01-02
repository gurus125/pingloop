import { NextResponse } from "next/server";
import { sessionCookieName } from "@shared/cookie";

const BACKEND = (process.env.BACKEND_URL ?? "http://127.0.0.1:4000").replace(/\/$/, "");
const SESSION_COOKIE = sessionCookieName();

/** Clears a stale/invalid session cookie and returns to the login screen (avoids redirect loops). */
export async function GET(req: Request) {
  const token = req.headers.get("cookie")?.split(/;\s*/).find((c) => c.startsWith(`${SESSION_COOKIE}=`))?.slice(SESSION_COOKIE.length + 1);
  if (token) await fetch(`${BACKEND}/api/auth/logout`, { method: "POST", headers: { authorization: `Bearer ${token}` } }).catch(() => {});
  const res = NextResponse.redirect(new URL("/login", req.url));
  res.cookies.delete(SESSION_COOKIE);
  return res;
}
