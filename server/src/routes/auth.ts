import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { authenticate, clearSessionCookie, setSessionCookie, bearerOrCookie } from "../app";
import * as auth from "../auth/service";
import { deleteSession } from "../auth/sessions";
import { getProfile } from "../data/misc";
import { env } from "../env";

const strict = { rateLimit: { max: () => env.authRateLimit, timeWindow: "1 minute" } };
const email = z.email("Enter a valid email address").max(254);
const meta = (req: FastifyRequest) => ({ userAgent: req.headers["user-agent"] ?? null, ip: req.ip });

export default async function authRoutes(app: FastifyInstance) {
  // Body: { email, password, name?, returnToken? }. returnToken=true is for native/API clients
  // that use "Authorization: Bearer"; browsers rely on the httpOnly cookie only.
  app.post("/register", { config: strict }, async (req, reply) => {
    const b = z
      .object({ email, password: z.string().max(200), name: z.string().trim().max(120).optional().nullable(), returnToken: z.boolean().optional() })
      .parse(req.body);
    const { user, session } = await auth.register(b, meta(req));
    setSessionCookie(reply, session.token, session.expiresAt);
    return reply.status(201).send({ user, expiresAt: session.expiresAt, ...(b.returnToken ? { token: session.token } : {}) });
  });

  app.post("/login", { config: strict }, async (req, reply) => {
    const b = z.object({ email, password: z.string().min(1).max(200), returnToken: z.boolean().optional() }).parse(req.body);
    const { user, session } = await auth.login(b, meta(req));
    setSessionCookie(reply, session.token, session.expiresAt);
    return { user, expiresAt: session.expiresAt, ...(b.returnToken ? { token: session.token } : {}) };
  });

  app.post("/logout", async (req, reply) => {
    const { token } = bearerOrCookie(req);
    if (token) await deleteSession(token);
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

  app.post("/reset-password", { config: strict }, async (req, reply) => {
    const b = z.object({ token: z.string().min(10).max(200), password: z.string().max(200) }).parse(req.body);
    const session = await auth.resetPassword(b.token, b.password, meta(req));
    setSessionCookie(reply, session.token, session.expiresAt);
    return { ok: true };
  });

  app.post("/change-password", { preHandler: authenticate, config: strict }, async (req) => {
    const b = z.object({ currentPassword: z.string().min(1).max(200), newPassword: z.string().max(200) }).parse(req.body);
    await auth.changePassword(req.auth!.user.id, req.auth!.sessionId, b.currentPassword, b.newPassword);
    return { ok: true };
  });

  app.post("/verify-email", { config: strict }, async (req) => {
    const b = z.object({ token: z.string().min(10).max(200) }).parse(req.body);
    await auth.verifyEmail(b.token);
    return { ok: true };
  });

  app.post("/resend-verification", { preHandler: authenticate, config: { rateLimit: { max: 3, timeWindow: "10 minutes" } } }, async (req) => {
    await auth.sendVerificationEmail(req.auth!.user);
    return { ok: true };
  });

  app.delete("/account", { preHandler: authenticate, config: strict }, async (req, reply) => {
    const b = z.object({ password: z.string().min(1).max(200) }).parse(req.body);
    await auth.deleteAccount(req.auth!.user.id, b.password);
    clearSessionCookie(reply);
    return { ok: true };
  });
}
