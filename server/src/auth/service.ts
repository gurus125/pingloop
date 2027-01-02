import { sql } from "../db";
import { env } from "../env";
import { HttpError } from "../data/followups";
import { sendSystemMail, layout } from "../mailer";
import { hashPassword, verifyPassword, passwordProblem, DUMMY_HASH } from "./password";
import { randomToken, sha256 } from "./tokens";
import { isBreachedPassword } from "./breach";
import { mfaEnabled, createMfaChallenge, readMfaChallenge, verifySecondFactor } from "./mfa";

async function assertPasswordOk(password: string, email: string | undefined, field = "password") {
  const problem = passwordProblem(password, email);
  if (problem) throw new HttpError(422, problem, { field });
  if (await isBreachedPassword(password)) {
    throw new HttpError(422, "This password has appeared in a known data breach. Please choose a different one.", { field });
  }
}
import { createSession, deleteUserSessions, type AuthUser } from "./sessions";

const MAX_FAILED_LOGINS = 10;
const LOCK_MINUTES = 15;
const RESET_TTL_MINUTES = 60;
const VERIFY_TTL_HOURS = 48;

interface Meta {
  userAgent?: string | null;
  ip?: string | null;
}

function normEmail(e: string) {
  return e.trim().toLowerCase();
}

export async function register(input: { email: string; password: string; name?: string | null; locale?: "en" | "hi" }, meta: Meta) {
  const email = normEmail(input.email);
  await assertPasswordOk(input.password, email);
  const hash = await hashPassword(input.password);
  let user: AuthUser;
  try {
    user = await sql.begin(async (tx) => {
      const [u] = await tx<AuthUser[]>`
        insert into users (email, password_hash) values (${email}, ${hash})
        returning id, email, email_verified_at, created_at`;
      await tx`insert into profiles (id, full_name, locale) values (${u.id}, ${input.name?.trim() || email.split("@")[0]}, ${input.locale ?? "en"})`;
      return u;
    });
  } catch (e) {
    if ((e as { code?: string }).code === "23505") throw new HttpError(409, "An account with this email already exists. Try signing in.", { field: "email" });
    throw e;
  }
  const session = await createSession(user.id, meta);
  // Verification is encouraged, not required to use the app.
  sendVerificationEmail(user).catch((e) => console.error("[auth] verification email failed:", e.message));
  return { user, session };
}

export async function login(input: { email: string; password: string }, meta: Meta) {
  const email = normEmail(input.email);
  const [u] = await sql<(AuthUser & { password_hash: string; failed_logins: number; locked_until: Date | null })[]>`
    select id, email, email_verified_at, created_at, password_hash, failed_logins, locked_until from users where email = ${email}`;
  if (!u) {
    await verifyPassword(input.password, DUMMY_HASH); // constant-ish timing
    throw new HttpError(401, "That email and password don't match.");
  }
  if (u.locked_until && u.locked_until.getTime() > Date.now()) {
    throw new HttpError(429, "Too many failed attempts. Try again in a few minutes or reset your password.");
  }
  const ok = await verifyPassword(input.password, u.password_hash);
  if (!ok) {
    const fails = u.failed_logins + 1;
    await sql`update users set failed_logins = ${fails},
                locked_until = ${fails >= MAX_FAILED_LOGINS ? new Date(Date.now() + LOCK_MINUTES * 60_000) : null}
               where id = ${u.id}`;
    throw new HttpError(401, "That email and password don't match.");
  }
  if (u.failed_logins || u.locked_until) await sql`update users set failed_logins = 0, locked_until = null where id = ${u.id}`;
  const user = { id: u.id, email: u.email, email_verified_at: u.email_verified_at, created_at: u.created_at };
  // Two-factor: the password step only yields a short-lived challenge, not a session.
  if (await mfaEnabled(u.id)) return { user, session: null, mfaChallenge: createMfaChallenge(u.id) };
  const session = await createSession(u.id, meta);
  return { user, session, mfaChallenge: null };
}

/** Second login step: exchange a valid challenge + code for a session. Failed codes count toward lockout. */
export async function completeMfaLogin(challenge: string, input: { code?: string; recoveryCode?: string }, meta: Meta) {
  const userId = readMfaChallenge(challenge);
  if (!userId) throw new HttpError(401, "Your sign-in expired. Enter your password again.");
  const [u] = await sql<(AuthUser & { locked_until: Date | null; failed_logins: number })[]>`
    select id, email, email_verified_at, created_at, locked_until, failed_logins from users where id = ${userId}`;
  if (!u) throw new HttpError(401, "Your sign-in expired. Enter your password again.");
  if (u.locked_until && u.locked_until.getTime() > Date.now()) throw new HttpError(429, "Too many failed attempts. Try again in a few minutes.");
  try {
    const via = await verifySecondFactor(userId, input);
    await sql`update users set failed_logins = 0, locked_until = null where id = ${userId}`;
    const session = await createSession(userId, meta);
    return { user: { id: u.id, email: u.email, email_verified_at: u.email_verified_at, created_at: u.created_at }, session, via };
  } catch (e) {
    const fails = u.failed_logins + 1;
    await sql`update users set failed_logins = ${fails}, locked_until = ${fails >= MAX_FAILED_LOGINS ? new Date(Date.now() + LOCK_MINUTES * 60_000) : null} where id = ${userId}`;
    throw e;
  }
}

async function issueToken(userId: string, purpose: "password_reset" | "email_verify" | "magic_login", ttlMs: number) {
  const token = randomToken(32);
  // Only the latest token of a purpose stays valid.
  await sql`update auth_tokens set used_at = now() where user_id = ${userId} and purpose = ${purpose} and used_at is null`;
  await sql`insert into auth_tokens (user_id, purpose, token_hash, expires_at)
            values (${userId}, ${purpose}, ${sha256(token)}, ${new Date(Date.now() + ttlMs)})`;
  return token;
}

async function consumeToken(token: string, purpose: "password_reset" | "email_verify" | "magic_login"): Promise<string | null> {
  if (!token || token.length > 200) return null;
  const [row] = await sql<{ user_id: string }[]>`
    update auth_tokens set used_at = now()
     where token_hash = ${sha256(token)} and purpose = ${purpose} and used_at is null and expires_at > now()
    returning user_id`;
  return row?.user_id ?? null;
}

/** Always resolves the same way whether or not the email exists (no account enumeration). */
export async function requestPasswordReset(emailRaw: string) {
  const email = normEmail(emailRaw);
  const [u] = await sql<{ id: string; email: string }[]>`select id, email from users where email = ${email}`;
  if (!u) return;
  // Throttle: at most one reset email per minute per account.
  const [recent] = await sql`select 1 from auth_tokens where user_id = ${u.id} and purpose = 'password_reset' and created_at > now() - interval '1 minute'`;
  if (recent) return;
  const token = await issueToken(u.id, "password_reset", RESET_TTL_MINUTES * 60_000);
  const url = `${env.appUrl}/reset-password?token=${encodeURIComponent(token)}`;
  await sendSystemMail({
    to: u.email,
    subject: "Reset your PingLoop password",
    text: `Someone (hopefully you) asked to reset your PingLoop password.\n\nChoose a new password here (valid for ${RESET_TTL_MINUTES} minutes):\n${url}\n\nIf you didn't ask for this, you can ignore this email.`,
    html: layout(
      "Reset your password",
      `Someone (hopefully you) asked to reset your PingLoop password. The link is valid for ${RESET_TTL_MINUTES} minutes.<br><br>If you didn't ask for this, ignore this email — your password stays the same.`,
      { label: "Choose a new password", url },
    ),
  });
}

export async function resetPassword(token: string, password: string, meta: Meta) {
  const userId = await consumeToken(token, "password_reset");
  if (!userId) throw new HttpError(400, "This reset link is invalid or has expired. Request a new one.");
  const [u] = await sql<{ email: string }[]>`select email from users where id = ${userId}`;
  await assertPasswordOk(password, u.email);
  await sql`update users set password_hash = ${await hashPassword(password)}, password_changed_at = now(),
                             failed_logins = 0, locked_until = null,
                             email_verified_at = coalesce(email_verified_at, now())
             where id = ${userId}`;
  await deleteUserSessions(userId); // sign out everywhere
  await securityEmail(userId, "Your PingLoop password was reset", "Your PingLoop password was reset using an email link. All devices were signed out.");
  return createSession(userId, meta);
}

async function securityEmail(userId: string, subject: string, body: string) {
  const [u] = await sql<{ email: string }[]>`select email from users where id = ${userId}`;
  if (!u) return;
  await sendSystemMail({
    to: u.email,
    subject,
    text: `${body}\n\nIf this wasn't you, reset your password now: ${env.appUrl}/forgot-password`,
    html: layout(subject, `${body}<br><br>If this wasn't you, reset your password immediately.`, { label: "Reset password", url: `${env.appUrl}/forgot-password` }),
  }).catch((e) => console.error("[auth] security email failed:", e.message));
}

/** Email the user when they sign in from a browser/device we haven't seen in 90 days. */
export async function notifyIfNewDevice(userId: string, sessionId: string, meta: Meta) {
  if (!meta.userAgent) return;
  const [seen] = await sql`
    select 1 from sessions where user_id = ${userId} and id <> ${sessionId} and user_agent = ${meta.userAgent.slice(0, 300)}
     and last_used_at > now() - interval '90 days' limit 1`;
  const [first] = await sql<{ n: number }[]>`select count(*)::int as n from sessions where user_id = ${userId}`;
  if (seen || first.n <= 1) return; // known device, or the very first session
  await securityEmail(userId, "New sign-in to PingLoop", `Your account was just signed in to from a new device (${meta.userAgent.slice(0, 120)}${meta.ip ? `, IP ${meta.ip}` : ""}).`);
}

export async function changePassword(userId: string, sessionId: string, current: string, next: string) {
  const [u] = await sql<{ email: string; password_hash: string }[]>`select email, password_hash from users where id = ${userId}`;
  if (!u || !(await verifyPassword(current, u.password_hash))) throw new HttpError(401, "Your current password is incorrect.", { field: "currentPassword" });
  await assertPasswordOk(next, u.email, "newPassword");
  await sql`update users set password_hash = ${await hashPassword(next)}, password_changed_at = now() where id = ${userId}`;
  await deleteUserSessions(userId, sessionId); // keep this device signed in
  await securityEmail(userId, "Your PingLoop password was changed", "The password for your PingLoop account was just changed. Other devices were signed out.");
}

/** Start an email change: confirm with the current password, verify the new address by link. */
export async function requestEmailChange(userId: string, password: string, newEmailRaw: string) {
  const newEmail = normEmail(newEmailRaw);
  const [u] = await sql<{ email: string; password_hash: string }[]>`select email, password_hash from users where id = ${userId}`;
  if (!u || !(await verifyPassword(password, u.password_hash))) throw new HttpError(401, "Password is incorrect.", { field: "password" });
  if (newEmail === u.email) throw new HttpError(422, "That's already your email address.", { field: "email" });
  const [taken] = await sql`select 1 from users where email = ${newEmail}`;
  if (taken) throw new HttpError(409, "Another account already uses that email.", { field: "email" });
  const token = randomToken(32);
  await sql`update auth_tokens set used_at = now() where user_id = ${userId} and purpose = 'email_change' and used_at is null`;
  await sql`insert into auth_tokens (user_id, purpose, token_hash, expires_at, new_email)
            values (${userId}, 'email_change', ${sha256(token)}, ${new Date(Date.now() + VERIFY_TTL_HOURS * 3600_000)}, ${newEmail})`;
  const url = `${env.appUrl}/verify-email?token=${encodeURIComponent(token)}&change=1`;
  await sendSystemMail({
    to: newEmail,
    subject: "Confirm your new PingLoop email",
    text: `Confirm that you want to use this address for your PingLoop account:\n${url}`,
    html: layout("Confirm your new email", "Confirm that you want to use this address for your PingLoop account.", { label: "Confirm new email", url }),
  });
  await securityEmail(userId, "Email change requested", `Someone asked to change your PingLoop sign-in email to ${newEmail}. It only takes effect once the new address is confirmed.`);
}

export async function confirmEmailChange(token: string) {
  if (!token || token.length > 200) throw new HttpError(400, "This confirmation link is invalid or has expired.");
  const [row] = await sql<{ user_id: string; new_email: string }[]>`
    update auth_tokens set used_at = now()
     where token_hash = ${sha256(token)} and purpose = 'email_change' and used_at is null and expires_at > now()
    returning user_id, new_email`;
  if (!row) throw new HttpError(400, "This confirmation link is invalid or has expired.");
  try {
    await sql`update users set email = ${row.new_email}, email_verified_at = now() where id = ${row.user_id}`;
  } catch (e) {
    if ((e as { code?: string }).code === "23505") throw new HttpError(409, "Another account already uses that email.");
    throw e;
  }
  return row.user_id;
}

export async function sendVerificationEmail(user: Pick<AuthUser, "id" | "email" | "email_verified_at">) {
  if (user.email_verified_at) return;
  const token = await issueToken(user.id, "email_verify", VERIFY_TTL_HOURS * 3600_000);
  const url = `${env.appUrl}/verify-email?token=${encodeURIComponent(token)}`;
  await sendSystemMail({
    to: user.email,
    subject: "Confirm your email for PingLoop",
    text: `Welcome to PingLoop! Confirm your email address:\n${url}`,
    html: layout("Welcome to PingLoop", "Confirm your email address so you can recover your account if you ever forget your password.", { label: "Confirm email", url }),
  });
}

export async function verifyEmail(token: string) {
  const userId = await consumeToken(token, "email_verify");
  if (!userId) throw new HttpError(400, "This confirmation link is invalid or has expired.");
  await sql`update users set email_verified_at = coalesce(email_verified_at, now()) where id = ${userId}`;
  return userId;
}

/** Passwordless sign-in: email a 15-minute single-use link (no account enumeration). */
export async function requestMagicLink(emailRaw: string) {
  const email = normEmail(emailRaw);
  const [u] = await sql<{ id: string; email: string }[]>`select id, email from users where email = ${email}`;
  if (!u) return;
  const [recent] = await sql`select 1 from auth_tokens where user_id = ${u.id} and purpose = 'magic_login' and created_at > now() - interval '1 minute'`;
  if (recent) return;
  const token = await issueToken(u.id, "magic_login", 15 * 60_000);
  const url = `${env.appUrl}/magic-link?token=${encodeURIComponent(token)}`;
  await sendSystemMail({
    to: u.email,
    subject: "Your PingLoop sign-in link",
    text: `Sign in to PingLoop (link valid for 15 minutes, single use):\n${url}\n\nIf you didn't ask for this, ignore this email.`,
    html: layout("Sign in to PingLoop", "This link is valid for 15 minutes and can be used once. If you didn't ask for it, you can ignore this email.", { label: "Sign in", url }),
  });
}

/** Exchange a magic link for a session — or an MFA challenge when 2FA is on. */
export async function completeMagicLink(token: string, meta: Meta) {
  const userId = await consumeToken(token, "magic_login");
  if (!userId) throw new HttpError(400, "This sign-in link is invalid or has expired. Request a new one.");
  // Clicking the emailed link proves control of the address.
  await sql`update users set email_verified_at = coalesce(email_verified_at, now()) where id = ${userId}`;
  if (await mfaEnabled(userId)) return { session: null, mfaChallenge: createMfaChallenge(userId), userId };
  return { session: await createSession(userId, meta), mfaChallenge: null, userId };
}

export async function deleteAccount(userId: string, password: string) {
  const [u] = await sql<{ password_hash: string }[]>`select password_hash from users where id = ${userId}`;
  if (!u || !(await verifyPassword(password, u.password_hash))) throw new HttpError(401, "Password is incorrect.", { field: "password" });
  await sql`delete from users where id = ${userId}`;
}
