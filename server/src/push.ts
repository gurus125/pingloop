// Push notifications via Firebase Cloud Messaging HTTP v1 (AND-02).
// Configure FCM_SERVICE_ACCOUNT_JSON (raw JSON or base64) from Firebase console →
// Project settings → Service accounts. Without it, push is silently disabled.
import { createSign } from "node:crypto";
import { sql } from "./db";
import { child } from "./logger";

const log = child("push");

interface ServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
  token_uri?: string;
}

let cached: { token: string; exp: number } | null = null;

function serviceAccount(): ServiceAccount | null {
  const raw = process.env.FCM_SERVICE_ACCOUNT_JSON;
  if (!raw) return null;
  try {
    const json = raw.trim().startsWith("{") ? raw : Buffer.from(raw, "base64").toString("utf8");
    return JSON.parse(json) as ServiceAccount;
  } catch {
    log.error("FCM_SERVICE_ACCOUNT_JSON is not valid JSON");
    return null;
  }
}

export function pushConfigured() {
  return !!serviceAccount();
}

async function accessToken(sa: ServiceAccount): Promise<string> {
  if (cached && cached.exp > Date.now() + 60_000) return cached.token;
  const tokenUri = sa.token_uri ?? "https://oauth2.googleapis.com/token";
  const now = Math.floor(Date.now() / 1000);
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const unsigned = `${b64({ alg: "RS256", typ: "JWT" })}.${b64({ iss: sa.client_email, scope: "https://www.googleapis.com/auth/firebase.messaging", aud: tokenUri, iat: now, exp: now + 3600 })}`;
  const signature = createSign("RSA-SHA256").update(unsigned).sign(sa.private_key).toString("base64url");
  const res = await fetch(tokenUri, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${unsigned}.${signature}` }),
    signal: AbortSignal.timeout(10_000),
  });
  const json = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error?: string };
  if (!res.ok || !json.access_token) throw new Error(`FCM auth failed: ${json.error ?? res.status}`);
  cached = { token: json.access_token, exp: Date.now() + (json.expires_in ?? 3600) * 1000 };
  return json.access_token;
}

export async function registerDevice(userId: string, token: string, platform: "android" | "ios" | "web") {
  await sql`insert into device_tokens (user_id, token, platform) values (${userId}, ${token}, ${platform})
            on conflict (token) do update set user_id = excluded.user_id, last_seen_at = now()`;
}

/** Send a notification to every device of a user. Dead tokens are removed. Never throws. */
export async function notifyUser(userId: string, n: { title: string; body: string; data?: Record<string, string> }): Promise<number> {
  const sa = serviceAccount();
  if (!sa) return 0;
  try {
    const devices = await sql<{ token: string }[]>`select token from device_tokens where user_id = ${userId}`;
    if (!devices.length) return 0;
    const bearer = await accessToken(sa);
    const base = (process.env.FCM_BASE_URL ?? "https://fcm.googleapis.com").replace(/\/$/, "");
    let sent = 0;
    for (const d of devices) {
      const res = await fetch(`${base}/v1/projects/${sa.project_id}/messages:send`, {
        method: "POST",
        headers: { authorization: `Bearer ${bearer}`, "content-type": "application/json" },
        body: JSON.stringify({ message: { token: d.token, notification: { title: n.title, body: n.body.slice(0, 180) }, data: n.data ?? {}, android: { priority: "high" } } }),
        signal: AbortSignal.timeout(10_000),
      });
      if (res.ok) sent++;
      else if (res.status === 404 || res.status === 400) {
        const j = (await res.json().catch(() => ({}))) as { error?: { status?: string } };
        if (res.status === 404 || j.error?.status === "INVALID_ARGUMENT") await sql`delete from device_tokens where token = ${d.token}`;
      }
    }
    return sent;
  } catch (e) {
    log.warn({ err: (e as Error).message }, "push failed");
    return 0;
  }
}
