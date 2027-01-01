import { createHash } from "node:crypto";

/**
 * Optional breached-password check (SEC-12) using Have I Been Pwned's k-anonymity range API:
 * only the first 5 hex chars of the SHA-1 leave the server. Enable with
 * PASSWORD_BREACH_CHECK=true. Fails open (network problems never block sign-up).
 */
export async function isBreachedPassword(password: string, fetchImpl: typeof fetch = fetch): Promise<boolean> {
  if (process.env.PASSWORD_BREACH_CHECK !== "true") return false;
  const hash = createHash("sha1").update(password).digest("hex").toUpperCase();
  const prefix = hash.slice(0, 5);
  const suffix = hash.slice(5);
  const base = (process.env.HIBP_BASE_URL ?? "https://api.pwnedpasswords.com").replace(/\/$/, "");
  try {
    const res = await fetchImpl(`${base}/range/${prefix}`, { headers: { "Add-Padding": "true", "User-Agent": "PingLoop" }, signal: AbortSignal.timeout(3000) });
    if (!res.ok) return false;
    const body = await res.text();
    return body.split(/\r?\n/).some((line) => {
      const [s, count] = line.split(":");
      return s === suffix && Number(count) > 0;
    });
  } catch {
    return false;
  }
}
