import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { authenticate, clearSessionCookie, setSessionCookie, bearerOrCookie } from "../app";
import * as auth from "../auth/service";
import * as mfa from "../auth/mfa";
import { deleteSession, getSession } from "../auth/sessions";
import { getProfile } from "../data/misc";
import { env } from "../env";
import { audit } from "../audit";
import { HttpError } from "../data/followups";
import { randomToken, sha256 } from "../auth/tokens";
import { sql } from "../db";

const strict = { rateLimit: { max: () => env.authRateLimit, timeWindow: "1 minute" } };
const email = z.email("Enter a valid email address").max(254);
const meta = (req: FastifyRequest) => ({ userAgent: req.headers["user-agent"] ?? null, ip: req.ip });

export default async function authRoutes(app: FastifyInstance) {
  // Body: { email, password, name?, returnToken? }. returnToken=true is for native/API clients
  // that use "Authorization: Bearer"; browsers rely on the httpOnly cookie only.
  app.post("/register", { config: strict }, async (req, reply) => {
    const b = z
      .object({
        email,
        password: z.string().max(200),
        name: z.string().trim().max(120).optional().nullable(),
        returnToken: z.boolean().optional(),
        locale: z.enum(["en", "hi"]).optional(), // the language chosen on the sign-up page
      })
      .parse(req.body);
    const { user, session } = await auth.register(b, meta(req));
    await audit(user.id, "register", req);
    setSessionCookie(reply, session.token, session.expiresAt);
    return reply.status(201).send({ user, expiresAt: session.expiresAt, ...(b.returnToken ? { token: session.token } : {}) });
  });

  app.post("/login", { config: strict }, async (req, reply) => {
    const b = z.object({ email, password: z.string().min(1).max(200), returnToken: z.boolean().optional() }).parse(req.body);
    let result: Awaited<ReturnType<typeof auth.login>>;
    try {
      result = await auth.login(b, meta(req));
    } catch (e) {
      const [u] = await sql<{ id: string }[]>`select id from users where email = ${b.email.trim().toLowerCase()}`;
      await audit(u?.id ?? null, "login_failed", req, { email: b.email.trim().toLowerCase().slice(0, 254) });
      throw e;
    }
    const { user, session, mfaChallenge } = result;
    if (!session) {
      await audit(user.id, "login_password_ok_mfa_pending", req);
      return { mfaRequired: true, mfaChallenge };
    }
    await audit(user.id, "login", req);
    auth.notifyIfNewDevice(user.id, session.sessionId, meta(req)).catch(() => {});
    setSessionCookie(reply, session.token, session.expiresAt);
    return { user, expiresAt: session.expiresAt, ...(b.returnToken ? { token: session.token } : {}) };
  });

  // ---- Two-factor authentication ------------------------------------------------
  app.post("/login/mfa", { config: strict }, async (req, reply) => {
    const b = z
      .object({ mfaChallenge: z.string().min(10).max(500), code: z.string().max(12).optional(), recoveryCode: z.string().max(20).optional(), returnToken: z.boolean().optional() })
      .parse(req.body);
    const { user, session, via } = await auth.completeMfaLogin(b.mfaChallenge, { code: b.code, recoveryCode: b.recoveryCode }, meta(req));
    await audit(user.id, via === "recovery" ? "login_recovery_code" : "login", req);
    auth.notifyIfNewDevice(user.id, session.sessionId, meta(req)).catch(() => {});
    setSessionCookie(reply, session.token, session.expiresAt);
    return { user, expiresAt: session.expiresAt, ...(b.returnToken ? { token: session.token } : {}) };
  });

  app.get("/mfa", { preHandler: authenticate }, async (req) => ({
    enabled: await mfa.mfaEnabled(req.auth!.user.id),
    recoveryCodesLeft: await mfa.remainingRecoveryCodes(req.auth!.user.id),
  }));

  app.post("/mfa/setup", { preHandler: authenticate, config: strict }, async (req) => {
    const s = await mfa.startMfaSetup(req.auth!.user.id, req.auth!.user.email);
    return { secret: s.secret, otpauthUri: s.uri, qrSvg: s.qrSvg };
  });

  app.post("/mfa/enable", { preHandler: authenticate, config: strict }, async (req) => {
    const b = z.object({ code: z.string().min(6).max(8) }).parse(req.body);
    const recoveryCodes = await mfa.confirmMfaSetup(req.auth!.user.id, b.code);
    await audit(req.auth!.user.id, "mfa_enabled", req);
    return { ok: true, recoveryCodes };
  });

  app.post("/mfa/disable", { preHandler: authenticate, config: strict }, async (req) => {
    const b = z.object({ password: z.string().min(1).max(200), code: z.string().min(6).max(20) }).parse(req.body);
    await mfa.disableMfa(req.auth!.user.id, b.password, b.code);
    await audit(req.auth!.user.id, "mfa_disabled", req);
    return { ok: true };
  });

  app.post("/logout", async (req, reply) => {
    const { token } = bearerOrCookie(req);
    const current = await getSession(token);
    if (token) await deleteSession(token);
    if (current) await audit(current.user.id, "logout", req);
    clearSessionCookie(reply);
    return { ok: true };
  });

  app.get("/me", { preHandler: authenticate }, async (req) => {
    const s = req.auth!;
    return { user: s.user, profile: await getProfile(s.user.id), sessionExpiresAt: s.expiresAt };
  });

  app.post("/forgot-password", { config: { rateLimit: { max: 5, timeWindow: "1 minute" } } }, async (req) => {
    const b = z.object({ email }).parse(req.body);
    await auth.requestPasswordReset(b.email);
    return { ok: true }; // same answer whether or not the account exists
  });

  app.post("/magic-link", { config: { rateLimit: { max: 5, timeWindow: "1 minute" } } }, async (req) => {
    const b = z.object({ email }).parse(req.body);
    await auth.requestMagicLink(b.email);
    return { ok: true }; // same answer whether or not the account exists
  });

  app.post("/magic-link/verify", { config: strict }, async (req, reply) => {
    const b = z.object({ token: z.string().min(10).max(200) }).parse(req.body);
    const r = await auth.completeMagicLink(b.token, meta(req));
    if (!r.session) return { mfaRequired: true, mfaChallenge: r.mfaChallenge };
    await audit(r.userId, "login_magic_link", req);
    setSessionCookie(reply, r.session.token, r.session.expiresAt);
    return { ok: true };
  });

  app.post("/reset-password", { config: strict }, async (req, reply) => {
    const b = z.object({ token: z.string().min(10).max(200), password: z.string().max(200) }).parse(req.body);
    const session = await auth.resetPassword(b.token, b.password, meta(req));
    const [s] = await sql<{ user_id: string }[]>`select user_id from sessions where id = ${session.sessionId}`;
    await audit(s?.user_id ?? null, "password_reset", req);
    setSessionCookie(reply, session.token, session.expiresAt);
    return { ok: true };
  });

  app.post("/change-password", { preHandler: authenticate, config: strict }, async (req) => {
    const b = z.object({ currentPassword: z.string().min(1).max(200), newPassword: z.string().max(200) }).parse(req.body);
    await auth.changePassword(req.auth!.user.id, req.auth!.sessionId, b.currentPassword, b.newPassword);
    await audit(req.auth!.user.id, "password_changed", req);
    return { ok: true };
  });

  app.post("/verify-email", { config: strict }, async (req) => {
    const b = z.object({ token: z.string().min(10).max(200), change: z.boolean().optional() }).parse(req.body);
    if (b.change) {
      const uid = await auth.confirmEmailChange(b.token);
      await audit(uid, "email_changed", req);
    } else await auth.verifyEmail(b.token);
    return { ok: true };
  });

  app.post("/change-email", { preHandler: authenticate, config: strict }, async (req) => {
    const b = z.object({ email, password: z.string().min(1).max(200) }).parse(req.body);
    await auth.requestEmailChange(req.auth!.user.id, b.password, b.email);
    await audit(req.auth!.user.id, "email_change_requested", req);
    return { ok: true };
  });

  app.post("/resend-verification", { preHandler: authenticate, config: { rateLimit: { max: 3, timeWindow: "10 minutes" } } }, async (req) => {
    await auth.sendVerificationEmail(req.auth!.user);
    return { ok: true };
  });

  // ---- Personal API tokens ---------------------------------------------------------
  app.get("/tokens", { preHandler: authenticate }, async (req) => ({
    items: await sql`select id, name, prefix, scopes, last_used_at, expires_at, created_at from api_tokens where user_id = ${req.auth!.user.id} order by created_at desc`,
  }));

  app.post("/tokens", { preHandler: authenticate, config: strict }, async (req, reply) => {
    const b = z
      .object({ name: z.string().trim().min(1).max(80), scopes: z.array(z.enum(["read", "write"])).min(1).default(["read"]), expiresInDays: z.number().int().min(1).max(3650).nullable().optional() })
      .parse(req.body);
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from api_tokens where user_id = ${req.auth!.user.id}`;
    if (n >= 20) throw new HttpError(422, "Up to 20 API tokens per account");
    const token = `plt_${randomToken(30)}`;
    const scopes = [...new Set(b.scopes.includes("write") ? ["read", "write"] : ["read"])];
    const [row] = await sql`
      insert into api_tokens (user_id, name, token_hash, prefix, scopes, expires_at)
      values (${req.auth!.user.id}, ${b.name}, ${sha256(token)}, ${token.slice(0, 12)}, ${scopes}, ${b.expiresInDays ? new Date(Date.now() + b.expiresInDays * 86400_000) : null})
      returning id, name, prefix, scopes, expires_at, created_at`;
    await audit(req.auth!.user.id, "api_token_created", req, { name: b.name, scopes });
    return reply.status(201).send({ token, item: row }); // the token is shown exactly once
  });

  app.delete("/tokens/:id", { preHandler: authenticate }, async (req) => {
    const id = String((req.params as { id: string }).id);
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new HttpError(404, "Not found");
    const r = await sql`delete from api_tokens where id = ${id} and user_id = ${req.auth!.user.id} returning name`;
    if (!r.length) throw new HttpError(404, "Not found");
    await audit(req.auth!.user.id, "api_token_revoked", req, { name: r[0].name });
    return { ok: true };
  });

  // ---- Active sessions (devices) ------------------------------------------------
  app.get("/sessions", { preHandler: authenticate }, async (req) => {
    const rows = await sql<{ id: string; user_agent: string | null; ip: string | null; created_at: Date; last_used_at: Date; expires_at: Date }[]>`
      select id, user_agent, ip, created_at, last_used_at, expires_at from sessions
       where user_id = ${req.auth!.user.id} and expires_at > now() order by last_used_at desc`;
    return { items: rows.map((r) => ({ ...r, current: r.id === req.auth!.sessionId })) };
  });

  app.delete("/sessions/:id", { preHandler: authenticate }, async (req) => {
    const id = String((req.params as { id: string }).id);
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new HttpError(404, "Not found");
    const r = await sql`delete from sessions where id = ${id} and user_id = ${req.auth!.user.id} returning id`;
    if (!r.length) throw new HttpError(404, "Not found");
    await audit(req.auth!.user.id, "session_revoked", req, { sessionId: id });
    return { ok: true };
  });

  app.post("/sessions/revoke-others", { preHandler: authenticate }, async (req) => {
    const r = await sql`delete from sessions where user_id = ${req.auth!.user.id} and id <> ${req.auth!.sessionId} returning id`;
    await audit(req.auth!.user.id, "sessions_revoked_others", req, { count: r.length });
    return { ok: true, revoked: r.length };
  });

  app.delete("/account", { preHandler: authenticate, config: strict }, async (req, reply) => {
    const b = z.object({ password: z.string().min(1).max(200) }).parse(req.body);
    await auth.deleteAccount(req.auth!.user.id, b.password);
    clearSessionCookie(reply);
    return { ok: true };
  });
}
