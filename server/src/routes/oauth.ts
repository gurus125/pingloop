import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { randomBytes } from "node:crypto";
import { sql } from "../db";
import { env } from "../env";
import { HttpError } from "../data/followups";
import { bearerOrCookie, setSessionCookie } from "../app";
import { getSession, createSession } from "../auth/sessions";
import { hashPassword } from "../auth/password";
import { mfaEnabled, createMfaChallenge } from "../auth/mfa";
import { notifyIfNewDevice } from "../auth/service";
import { audit } from "../audit";
import { saveIntegration } from "../channels/integrations";
import { beginAuthorization, completeAuthorization, openState, safeNext, loginProviders, configuredProviders, OAUTH_MAIL_PRESETS, type OAuthProvider } from "../auth/oauth";

const COOKIE = "pl_oauth";
const PROVIDERS: OAuthProvider[] = ["google", "microsoft"];

function provider(req: FastifyRequest): OAuthProvider {
  const p = (req.params as { provider?: string }).provider as OAuthProvider;
  if (!PROVIDERS.includes(p)) throw new HttpError(404, "Not found");
  return p;
}

function cookieOpts() {
  return { httpOnly: true, secure: env.cookieSecure, sameSite: "lax" as const, path: "/api/oauth", maxAge: 600 };
}

function bounce(reply: FastifyReply, path: string) {
  return reply.redirect(`${env.appUrl}${path}`, 302);
}

export default async function oauthRoutes(app: FastifyInstance) {
  /** Which external sign-in / mailbox options the server has credentials for. */
  app.get("/providers", async () => ({ login: loginProviders(), mail: configuredProviders() }));

  app.get("/:provider/start", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (req, reply) => {
    const p = provider(req);
    const q = req.query as { purpose?: string; next?: string };
    const purpose = q.purpose === "email" ? "email" : "login";
    let uid: string | undefined;
    if (purpose === "email") {
      const session = await getSession(bearerOrCookie(req).token);
      if (!session) return bounce(reply, "/login?next=/settings/integrations");
      if (!session.user.email_verified_at && process.env.REQUIRE_VERIFIED_EMAIL_FOR_LIVE !== "false") {
        return bounce(reply, `/settings/integrations?oauth_error=${encodeURIComponent("Confirm your email address before connecting a mailbox.")}`);
      }
      uid = session.user.id;
    } else if (p !== "google") throw new HttpError(404, "Not found");
    const { url, cookie } = await beginAuthorization(p, purpose, safeNext(q.next, purpose === "email" ? "/settings/integrations" : "/dashboard"), uid);
    reply.setCookie(COOKIE, cookie, cookieOpts());
    return reply.redirect(url, 302);
  });

  app.get("/:provider/callback", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (req, reply) => {
    const p = provider(req);
    const q = req.query as { code?: string; state?: string; error?: string; error_description?: string };
    const st = openState(req.cookies?.[COOKIE]);
    reply.clearCookie(COOKIE, { path: "/api/oauth" });
    const failPath = (msg: string) =>
      st?.purpose === "email" ? `/settings/integrations?oauth_error=${encodeURIComponent(msg)}` : `/login?error=${encodeURIComponent(msg)}`;
    if (q.error) return bounce(reply, failPath(q.error === "access_denied" ? "Sign-in was cancelled." : `Sign-in failed: ${q.error_description ?? q.error}`));
    if (!st || !q.state || q.state !== st.state || !q.code) return bounce(reply, failPath("That sign-in attempt expired. Please try again."));
    // Only Google identities can sign in; Microsoft is used solely to connect an Outlook mailbox.
    if (st.purpose === "login" && p !== "google") return bounce(reply, failPath("This sign-in option isn't available."));

    let tokens;
    try {
      tokens = await completeAuthorization(p, q.code, st);
    } catch (e) {
      return bounce(reply, failPath((e as Error).message));
    }
    const id = tokens.identity;

    // ---- Connect Gmail / Outlook as the email sender (EM-06) ----
    if (st.purpose === "email") {
      if (!st.uid) return bounce(reply, failPath("Please sign in again."));
      if (!tokens.refreshToken) return bounce(reply, failPath("The provider didn't grant offline access. Remove PingLoop from your account's connected apps and try again."));
      const preset = OAUTH_MAIL_PRESETS[p];
      const [existing] = await sql<{ config: Record<string, unknown> }[]>`select config from integrations where user_id = ${st.uid} and type = 'email'`;
      await saveIntegration(
        st.uid,
        "email",
        "live",
        {
          provider: "oauth",
          oauthProvider: p,
          fromEmail: id.email,
          fromName: (existing?.config?.fromName as string) || id.name || "",
          replyTo: (existing?.config?.replyTo as string) || "",
          smtpHost: preset.smtpHost,
          smtpPort: preset.smtpPort,
          smtpSecure: preset.smtpSecure,
          smtpUser: id.email,
          imapEnabled: true,
          imapHost: preset.imapHost,
          imapPort: preset.imapPort,
          imapSecure: true,
          imapUser: id.email,
        },
        { refreshToken: tokens.refreshToken, smtpPassword: "", imapPassword: "", resendApiKey: "" },
      );
      await audit(st.uid, "email_oauth_connected", req, { provider: p, email: id.email });
      return bounce(reply, `${safeNext(st.next, "/settings/integrations")}?connected=${p}`);
    }

    // ---- Sign in with Google (AUTH-04) ----
    const [linked] = await sql<{ user_id: string }[]>`select user_id from oauth_identities where provider = ${p} and subject = ${id.subject}`;
    let userId = linked?.user_id;
    if (!userId) {
      if (!id.emailVerified) return bounce(reply, failPath("Your Google account's email isn't verified."));
      const [byEmail] = await sql<{ id: string }[]>`select id from users where email = ${id.email}`;
      if (byEmail) userId = byEmail.id; // verified email proves ownership → link
      else {
        userId = await sql.begin(async (tx) => {
          const [u] = await tx<{ id: string }[]>`
            insert into users (email, password_hash, email_verified_at) values (${id.email}, ${await hashPassword(randomBytes(32).toString("base64url"))}, now())
            returning id`;
          await tx`insert into profiles (id, full_name) values (${u.id}, ${id.name ?? id.email.split("@")[0]})`;
          return u.id;
        });
        await audit(userId, "register_google", req);
      }
      await sql`insert into oauth_identities (user_id, provider, subject, email) values (${userId}, ${p}, ${id.subject}, ${id.email}) on conflict (provider, subject) do nothing`;
    }
    await sql`update oauth_identities set last_login_at = now() where provider = ${p} and subject = ${id.subject}`;
    await sql`update users set email_verified_at = coalesce(email_verified_at, now()) where id = ${userId} and email = ${id.email}`;
    if (await mfaEnabled(userId)) return bounce(reply, `/login?mfa=${encodeURIComponent(createMfaChallenge(userId))}`);
    const meta = { userAgent: req.headers["user-agent"] ?? null, ip: req.ip };
    const session = await createSession(userId, meta);
    await audit(userId, "login_google", req);
    notifyIfNewDevice(userId, session.sessionId, meta).catch(() => {});
    setSessionCookie(reply, session.token, session.expiresAt);
    return bounce(reply, safeNext(st.next, "/dashboard"));
  });
}
