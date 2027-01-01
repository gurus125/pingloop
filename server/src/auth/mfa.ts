import { createHmac } from "node:crypto";
import QRCode from "qrcode";
import { sql } from "../db";
import { env } from "../env";
import { HttpError } from "../data/followups";
import { encryptJson, decryptJson, safeEqual } from "../crypto";
import { verifyPassword } from "./password";
import { sha256 } from "./tokens";
import { generateTotpSecret, otpauthUri, verifyTotp, generateRecoveryCodes } from "./totp";

const CHALLENGE_TTL_MS = 5 * 60_000;

function challengeKey() {
  return createHmac("sha256", env.encryptionKey ?? "dev-mfa-key").update("pingloop-mfa-challenge").digest();
}

/** Short-lived signed token proving the password step succeeded (no session yet). */
export function createMfaChallenge(userId: string): string {
  const payload = Buffer.from(JSON.stringify({ u: userId, e: Date.now() + CHALLENGE_TTL_MS })).toString("base64url");
  return `${payload}.${createHmac("sha256", challengeKey()).update(payload).digest("base64url")}`;
}

export function readMfaChallenge(token: string): string | null {
  const [payload, sig] = (token ?? "").split(".");
  if (!payload || !sig || token.length > 500) return null;
  if (!safeEqual(sig, createHmac("sha256", challengeKey()).update(payload).digest("base64url"))) return null;
  try {
    const { u, e } = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    return typeof u === "string" && typeof e === "number" && e > Date.now() ? u : null;
  } catch {
    return null;
  }
}

export async function mfaEnabled(userId: string): Promise<boolean> {
  const [u] = await sql<{ on: boolean }[]>`select totp_enabled_at is not null as on from users where id = ${userId}`;
  return !!u?.on;
}

export async function startMfaSetup(userId: string, email: string) {
  if (await mfaEnabled(userId)) throw new HttpError(409, "Two-factor authentication is already on");
  const secret = generateTotpSecret();
  await sql`update users set totp_pending_encrypted = ${encryptJson({ secret })} where id = ${userId}`;
  const uri = otpauthUri(secret, email);
  const qrSvg = await QRCode.toString(uri, { type: "svg", margin: 1, width: 200, errorCorrectionLevel: "M" });
  return { secret, uri, qrSvg };
}

export async function confirmMfaSetup(userId: string, code: string) {
  const [u] = await sql<{ totp_pending_encrypted: string | null }[]>`select totp_pending_encrypted from users where id = ${userId}`;
  if (!u?.totp_pending_encrypted) throw new HttpError(409, "Start setup first");
  const { secret } = decryptJson<{ secret: string }>(u.totp_pending_encrypted);
  const step = verifyTotp(secret, code);
  if (step == null) throw new HttpError(422, "That code isn't right. Check your authenticator app's time and try again.", { field: "code" });
  const codes = generateRecoveryCodes();
  await sql.begin(async (tx) => {
    await tx`update users set totp_secret_encrypted = ${u.totp_pending_encrypted}, totp_pending_encrypted = null,
                              totp_enabled_at = now(), totp_last_step = ${step} where id = ${userId}`;
    await tx`delete from mfa_recovery_codes where user_id = ${userId}`;
    for (const c of codes) await tx`insert into mfa_recovery_codes (user_id, code_hash) values (${userId}, ${sha256(c)})`;
  });
  return codes;
}

/** Verify a TOTP or recovery code for the login step. Rejects replays of the same 30s code. */
export async function verifySecondFactor(userId: string, input: { code?: string; recoveryCode?: string }): Promise<"totp" | "recovery"> {
  if (input.recoveryCode) {
    const normalized = input.recoveryCode.trim().toLowerCase();
    const [row] = await sql<{ id: string }[]>`
      update mfa_recovery_codes set used_at = now()
       where id = (select id from mfa_recovery_codes where user_id = ${userId} and code_hash = ${sha256(normalized)} and used_at is null limit 1)
      returning id`;
    if (!row) throw new HttpError(401, "That recovery code isn't valid or was already used.");
    return "recovery";
  }
  const [u] = await sql<{ totp_secret_encrypted: string | null; totp_last_step: string | null }[]>`
    select totp_secret_encrypted, totp_last_step from users where id = ${userId}`;
  if (!u?.totp_secret_encrypted) throw new HttpError(409, "Two-factor authentication isn't enabled");
  const { secret } = decryptJson<{ secret: string }>(u.totp_secret_encrypted);
  const step = verifyTotp(secret, input.code ?? "");
  if (step == null || (u.totp_last_step != null && step <= Number(u.totp_last_step))) throw new HttpError(401, "That code isn't right or was already used.");
  await sql`update users set totp_last_step = ${step} where id = ${userId}`;
  return "totp";
}

export async function disableMfa(userId: string, password: string, code: string) {
  const [u] = await sql<{ password_hash: string }[]>`select password_hash from users where id = ${userId}`;
  if (!u || !(await verifyPassword(password, u.password_hash))) throw new HttpError(401, "Password is incorrect.", { field: "password" });
  await verifySecondFactor(userId, /^\d{6}$/.test(code.trim()) ? { code } : { recoveryCode: code });
  await sql`update users set totp_secret_encrypted = null, totp_pending_encrypted = null, totp_enabled_at = null, totp_last_step = null where id = ${userId}`;
  await sql`delete from mfa_recovery_codes where user_id = ${userId}`;
}

export async function remainingRecoveryCodes(userId: string): Promise<number> {
  const [r] = await sql<{ n: number }[]>`select count(*)::int as n from mfa_recovery_codes where user_id = ${userId} and used_at is null`;
  return r.n;
}
