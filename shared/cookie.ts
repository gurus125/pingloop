/**
 * Session cookie name, shared by the API (sets it) and the web app (reads it).
 * Over https the "__Host-" prefix is used: browsers then require Secure, no Domain and Path=/,
 * which prevents subdomain cookie injection. Override with SESSION_COOKIE_NAME.
 */
export function sessionCookieName(env: Record<string, string | undefined> = process.env): string {
  if (env.SESSION_COOKIE_NAME) return env.SESSION_COOKIE_NAME;
  const secure = env.COOKIE_SECURE ? env.COOKIE_SECURE === "true" : (env.APP_URL ?? "").startsWith("https://");
  return secure ? "__Host-pl_session" : "pl_session";
}
