import { NextResponse, type NextRequest } from "next/server";

// Lightweight gate: the API validates sessions; here we only route signed-out users to
// /login and signed-in users away from the auth screens. An expired cookie is caught by
// the API (401) and the page redirects to /login.
const SESSION_COOKIE = process.env.SESSION_COOKIE_NAME ?? "pl_session";
const PUBLIC = ["/", "/auth/signout", "/login", "/signup", "/forgot-password", "/reset-password", "/verify-email", "/offline"];

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const hasSession = !!request.cookies.get(SESSION_COOKIE)?.value;
  const isPublic = PUBLIC.includes(pathname);
  if (!hasSession && !isPublic) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = pathname !== "/dashboard" ? `?next=${encodeURIComponent(pathname + search)}` : "";
    return NextResponse.redirect(url);
  }
  if (hasSession && (pathname === "/login" || pathname === "/signup" || pathname === "/")) {
    const url = request.nextUrl.clone();
    url.pathname = "/dashboard";
    url.search = "";
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico|icons|manifest.webmanifest|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)"],
};
