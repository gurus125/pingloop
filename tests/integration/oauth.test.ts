import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";
import { createServer, type Server } from "node:http";
import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from "node:crypto";
import { SMTPServer } from "smtp-server";
import { buildApp } from "@server/app";
import { sql, closeSql } from "@server/db";
import { createFollowup } from "@server/data/followups";
import { createFollowupSchema } from "@server/validation";
import { processFollowup, deliverMessage } from "@server/engine/core";
import { getSecrets } from "@server/channels/integrations";
import type { Message } from "@shared/types";
import { createTestUser, deleteTestUser } from "../helpers";

// ---------------------------------------------------------------------------------------
// Fake OpenID provider: discovery, JWKS, token endpoint (PKCE + refresh grants).
// ---------------------------------------------------------------------------------------
const CLIENT_ID = "test-client.apps.example";
const CLIENT_SECRET = "test-client-secret";
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const rogue = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;
const KID = "k1";

interface PendingCode {
  challenge: string;
  claims: Record<string, unknown>;
  signer?: KeyObject;
}
const codes = new Map<string, PendingCode>();
const refreshTokens = new Map<string, string>(); // refresh → email (revocable)
const issuedAccess = new Set<string>();
let issuer = "";
let idp: Server;

function jwt(claims: Record<string, unknown>, key: KeyObject = privateKey) {
  const h = Buffer.from(JSON.stringify({ alg: "RS256", kid: KID, typ: "JWT" })).toString("base64url");
  const p = Buffer.from(JSON.stringify(claims)).toString("base64url");
  return `${h}.${p}.${sign("RSA-SHA256", Buffer.from(`${h}.${p}`), key).toString("base64url")}`;
}

async function readForm(req: import("node:http").IncomingMessage) {
  let body = "";
  for await (const c of req) body += c;
  return new URLSearchParams(body);
}

// ---------------------------------------------------------------------------------------
// SMTP server that only accepts XOAUTH2 with an access token the provider issued.
// ---------------------------------------------------------------------------------------
const received: Array<{ user: string; to: string[]; raw: string }> = [];
let smtp: SMTPServer;
let smtpPort = 0;

let app: FastifyInstance;
const created: string[] = [];

beforeAll(async () => {
  idp = createServer(async (req, res) => {
    const url = new URL(req.url!, issuer);
    const json = (code: number, v: unknown) => {
      res.writeHead(code, { "content-type": "application/json" });
      res.end(JSON.stringify(v));
    };
    if (url.pathname === "/.well-known/openid-configuration") {
      return json(200, { issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/jwks` });
    }
    if (url.pathname === "/jwks") return json(200, { keys: [{ ...publicKey.export({ format: "jwk" }), kid: KID, alg: "RS256", use: "sig" }] });
    if (url.pathname === "/token" && req.method === "POST") {
      const f = await readForm(req);
      if (f.get("client_id") !== CLIENT_ID || f.get("client_secret") !== CLIENT_SECRET) return json(401, { error: "invalid_client" });
      if (f.get("grant_type") === "authorization_code") {
        const pending = codes.get(f.get("code") ?? "");
        codes.delete(f.get("code") ?? "");
        if (!pending) return json(400, { error: "invalid_grant" });
        if (createHash("sha256").update(f.get("code_verifier") ?? "").digest("base64url") !== pending.challenge) {
          return json(400, { error: "invalid_grant", error_description: "PKCE verification failed" });
        }
        const refresh = `rt-${randomBytes(8).toString("hex")}`;
        refreshTokens.set(refresh, String(pending.claims.email));
        const access = `at-${randomBytes(8).toString("hex")}`;
        issuedAccess.add(access);
        return json(200, { access_token: access, refresh_token: refresh, expires_in: 3600, id_token: jwt(pending.claims, pending.signer) });
      }
      if (f.get("grant_type") === "refresh_token") {
        if (!refreshTokens.has(f.get("refresh_token") ?? "")) return json(400, { error: "invalid_grant", error_description: "Token has been expired or revoked." });
        const access = `at-${randomBytes(8).toString("hex")}`;
        issuedAccess.add(access);
        return json(200, { access_token: access, expires_in: 3600 });
      }
    }
    json(404, { error: "not_found" });
  });
  await new Promise<void>((r) => idp.listen(0, "127.0.0.1", r));
  issuer = `http://127.0.0.1:${(idp.address() as { port: number }).port}`;

  smtp = new SMTPServer({
    authMethods: ["XOAUTH2"],
    authOptional: false,
    disabledCommands: ["STARTTLS"],
    logger: false,
    onAuth(auth, _session, cb) {
      if (auth.method === "XOAUTH2" && auth.accessToken && issuedAccess.has(auth.accessToken)) return cb(null, { user: auth.username });
      return cb(Object.assign(new Error("Invalid credentials"), { responseCode: 535 }) as never);
    },
    onData(stream, session, cb) {
      let raw = "";
      stream.on("data", (c) => (raw += c));
      stream.on("end", () => {
        received.push({ user: String(session.user), to: session.envelope.rcptTo.map((r) => r.address), raw });
        cb();
      });
    },
  });
  await new Promise<void>((r) => smtp.listen(0, "127.0.0.1", r));
  smtpPort = (smtp.server.address() as { port: number }).port;

  process.env.GOOGLE_CLIENT_ID = CLIENT_ID;
  process.env.GOOGLE_CLIENT_SECRET = CLIENT_SECRET;
  process.env.GOOGLE_ISSUER = issuer;
  app = await buildApp();
});

afterAll(async () => {
  for (const id of created) await deleteTestUser(id);
  await sql`delete from users where email like 'g-%@gmail.test'`;
  delete process.env.GOOGLE_CLIENT_ID;
  delete process.env.GOOGLE_CLIENT_SECRET;
  delete process.env.GOOGLE_ISSUER;
  await app.close();
  await new Promise((r) => idp.close(r));
  await new Promise((r) => smtp.close(() => r(undefined)));
  await closeSql();
});

/** Run the redirect dance: start → (provider issues a code) → callback. */
async function googleFlow(
  claims: Record<string, unknown>,
  opts: { query?: string; cookie?: string; signer?: KeyObject; mutate?: (c: Record<string, unknown>, p: URLSearchParams) => void; tamperState?: boolean } = {},
) {
  const start = await app.inject({ method: "GET", url: `/api/oauth/google/start${opts.query ?? ""}`, headers: opts.cookie ? { cookie: opts.cookie } : {} });
  expect(start.statusCode).toBe(302);
  const loc = new URL(start.headers.location as string);
  const p = loc.searchParams;
  const stateCookie = start.cookies.find((c) => c.name === "pl_oauth")!;
  const full = { iss: issuer, aud: CLIENT_ID, exp: Math.floor(Date.now() / 1000) + 600, iat: Math.floor(Date.now() / 1000), nonce: p.get("nonce"), ...claims };
  opts.mutate?.(full, p);
  const code = `code-${randomBytes(6).toString("hex")}`;
  codes.set(code, { challenge: p.get("code_challenge")!, claims: full, signer: opts.signer });
  const state = opts.tamperState ? "wrong-state" : p.get("state");
  const cb = await app.inject({
    method: "GET",
    url: `/api/oauth/google/callback?code=${code}&state=${state}`,
    headers: { cookie: `pl_oauth=${stateCookie.value}${opts.cookie ? `; ${opts.cookie}` : ""}` },
  });
  return { start, loc, cb, session: cb.cookies.find((c) => c.name === "pl_session") };
}

const sub = () => `g-${randomBytes(6).toString("hex")}`;

describe("Sign in with Google (AUTH-04)", () => {
  it("advertises Google only when configured", async () => {
    const r = await app.inject({ method: "GET", url: "/api/oauth/providers" });
    expect(r.json()).toMatchObject({ login: { google: true }, mail: { google: true, microsoft: false } });
  });

  it("creates a verified account on first sign-in (PKCE S256, state cookie) and signs the same user in next time", async () => {
    const s = sub();
    const email = `${s}@gmail.test`;
    const first = await googleFlow({ sub: s, email, email_verified: true, name: "Gia Google" });
    expect(first.loc.origin + first.loc.pathname).toBe(`${issuer}/authorize`);
    expect(first.loc.searchParams.get("code_challenge_method")).toBe("S256");
    expect(first.loc.searchParams.get("scope")).toBe("openid email profile");
    expect(first.loc.searchParams.get("redirect_uri")).toMatch(/\/api\/oauth\/google\/callback$/);
    const stateCookie = first.start.cookies.find((c) => c.name === "pl_oauth")!;
    expect(stateCookie).toMatchObject({ httpOnly: true, sameSite: "Lax", path: "/api/oauth" });
    expect(first.cb.statusCode).toBe(302);
    expect(first.cb.headers.location).toMatch(/\/dashboard$/);
    expect(first.session?.value).toBeTruthy();

    const [u] = await sql<{ id: string; email_verified_at: Date | null }[]>`select id, email_verified_at from users where email = ${email}`;
    expect(u.email_verified_at).not.toBeNull();
    const [prof] = await sql<{ full_name: string }[]>`select full_name from profiles where id = ${u.id}`;
    expect(prof.full_name).toBe("Gia Google");
    const me = await app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie: `pl_session=${first.session!.value}` } });
    expect(me.json().user.email).toBe(email);

    const again = await googleFlow({ sub: s, email, email_verified: true });
    expect(again.session?.value).toBeTruthy();
    expect(await sql`select 1 from users where email = ${email}`).toHaveLength(1);
    expect(await sql`select 1 from oauth_identities where user_id = ${u.id}`).toHaveLength(1);
  });

  it("links to an existing password account with the same verified email", async () => {
    const existing = await createTestUser(`g-link-${randomBytes(4).toString("hex")}@gmail.test`);
    created.push(existing.id);
    const r = await googleFlow({ sub: sub(), email: existing.email, email_verified: true });
    expect(r.session?.value).toBeTruthy();
    const [link] = await sql<{ user_id: string }[]>`select user_id from oauth_identities where email = ${existing.email}`;
    expect(link.user_id).toBe(existing.id);
  });

  it("refuses unverified Google emails, state mismatches, missing cookies, forged tokens and wrong audiences", async () => {
    const email = `${sub()}@gmail.test`;
    const unverified = await googleFlow({ sub: sub(), email, email_verified: false });
    expect(unverified.session).toBeUndefined();
    expect(unverified.cb.headers.location).toMatch(/\/login\?error=.*verified/);

    const badState = await googleFlow({ sub: sub(), email, email_verified: true }, { tamperState: true });
    expect(badState.session).toBeUndefined();
    expect(badState.cb.headers.location).toMatch(/expired/);

    const noCookie = await app.inject({ method: "GET", url: "/api/oauth/google/callback?code=x&state=y" });
    expect(noCookie.headers.location).toMatch(/\/login\?error=/);
    const forgedCookie = await app.inject({ method: "GET", url: "/api/oauth/google/callback?code=x&state=y", headers: { cookie: "pl_oauth=eyJ4IjoxfQ.bad" } });
    expect(forgedCookie.headers.location).toMatch(/\/login\?error=/);

    const forged = await googleFlow({ sub: sub(), email, email_verified: true }, { signer: rogue });
    expect(forged.session).toBeUndefined();
    expect(decodeURIComponent(forged.cb.headers.location as string)).toMatch(/signature/);

    const wrongAud = await googleFlow({ sub: sub(), email, email_verified: true }, { mutate: (c) => (c.aud = "someone-else") });
    expect(wrongAud.session).toBeUndefined();
    const wrongNonce = await googleFlow({ sub: sub(), email, email_verified: true }, { mutate: (c) => (c.nonce = "replayed") });
    expect(wrongNonce.session).toBeUndefined();
    const expired = await googleFlow({ sub: sub(), email, email_verified: true }, { mutate: (c) => (c.exp = 1000) });
    expect(expired.session).toBeUndefined();
    expect(await sql`select 1 from users where email = ${email}`).toHaveLength(0);

    const cancelled = await app.inject({ method: "GET", url: "/api/oauth/google/callback?error=access_denied" });
    expect(decodeURIComponent(cancelled.headers.location as string)).toMatch(/cancelled/);
  });

  it("requires the TOTP step for 2FA accounts and never redirects off-site", async () => {
    const u = await createTestUser(`g-mfa-${randomBytes(4).toString("hex")}@gmail.test`);
    created.push(u.id);
    await sql`update users set totp_enabled_at = now(), totp_secret_encrypted = 'x' where id = ${u.id}`;
    const r = await googleFlow({ sub: sub(), email: u.email, email_verified: true });
    expect(r.session).toBeUndefined();
    expect(r.cb.headers.location).toMatch(/\/login\?mfa=/);

    const evil = await googleFlow({ sub: sub(), email: `${sub()}@gmail.test`, email_verified: true }, { query: "?next=//evil.example/steal" });
    expect(evil.cb.headers.location).toMatch(/\/dashboard$/);
    const kept = await googleFlow({ sub: sub(), email: `${sub()}@gmail.test`, email_verified: true }, { query: "?next=/loops" });
    expect(kept.cb.headers.location).toMatch(/\/loops$/);
  });
});

describe("Gmail / Outlook OAuth sending (EM-06)", () => {
  it("connects a mailbox, sends with XOAUTH2 using a refreshed access token, and fails clearly once revoked", async () => {
    const u = await createTestUser(`mailer-${randomBytes(4).toString("hex")}@example.com`);
    created.push(u.id);
    await sql`update users set email_verified_at = now() where id = ${u.id}`;
    const login = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: u.email, password: u.password }, remoteAddress: "10.12.0.1" });
    const cookie = `pl_session=${login.cookies.find((c) => c.name === "pl_session")!.value}`;

    // Not signed in → bounced to login; signed in → the Gmail scope and offline access are requested.
    const anon = await app.inject({ method: "GET", url: "/api/oauth/google/start?purpose=email" });
    expect(anon.headers.location).toMatch(/\/login/);
    const gmail = `${sub()}@gmail.test`;
    const r = await googleFlow({ sub: sub(), email: gmail, email_verified: true, name: "Sender" }, { query: "?purpose=email", cookie });
    expect(r.loc.searchParams.get("scope")).toContain("https://mail.google.com/");
    expect(r.loc.searchParams.get("access_type")).toBe("offline");
    expect(r.cb.headers.location).toMatch(/\/settings\/integrations\?connected=google$/);

    const [integ] = await sql<{ id: string; mode: string; config: Record<string, unknown> }[]>`select id, mode, config from integrations where user_id = ${u.id} and type = 'email'`;
    expect(integ.mode).toBe("live");
    expect(integ.config).toMatchObject({ provider: "oauth", oauthProvider: "google", fromEmail: gmail, smtpHost: "smtp.gmail.com" });
    const secrets = await getSecrets<{ refreshToken?: string }>(integ.id);
    expect(secrets?.refreshToken).toMatch(/^rt-/);
    const [{ ciphertext }] = await sql<{ ciphertext: string }[]>`select ciphertext from integration_secrets where integration_id = ${integ.id}`;
    expect(ciphertext).not.toContain(secrets!.refreshToken!); // encrypted at rest
    // The settings API never exposes the token.
    const view = await app.inject({ method: "GET", url: "/api/integrations", headers: { cookie } });
    expect(view.body).not.toContain(secrets!.refreshToken!);

    // Point SMTP at the local XOAUTH2-only server (the Gmail preset can't be reached from tests).
    await sql`update integrations set config = config || ${sql.json({ smtpHost: "127.0.0.1", smtpPort, smtpSecure: false, imapEnabled: false })} where id = ${integ.id}`;
    const f = await createFollowup(u.id, createFollowupSchema.parse({ contactName: "Rae", email: "rae@client.test", channels: ["email"], initialMessage: "Hi Rae, checking in", intervalMinutes: 60 }));
    const p = await processFollowup(f.id);
    if (p.outcome !== "sent") throw new Error("expected sent");
    expect(await deliverMessage(p.messageIds[0])).toBe("sent");
    const got = received.at(-1)!;
    expect(got.user).toBe(gmail);
    expect(got.to).toEqual(["rae@client.test"]);
    expect(got.raw).toContain("Hi Rae, checking in");

    // Revoked at the provider → the send fails with a reconnect message, not a silent retry loop.
    refreshTokens.clear();
    const { accessTokenFromRefresh } = await import("@server/auth/oauth");
    await expect(accessTokenFromRefresh("google", "rt-revoked")).rejects.toThrow(/reconnect/);

    // Disconnect: back to mock mode, refresh token deleted.
    const d = await app.inject({ method: "POST", url: "/api/integrations/email/oauth/disconnect", headers: { cookie } });
    expect(d.statusCode).toBe(200);
    const [after] = await sql<{ mode: string; config: Record<string, unknown> }[]>`select mode, config from integrations where id = ${integ.id}`;
    expect(after).toMatchObject({ mode: "mock", config: { provider: "smtp" } });
    expect((await getSecrets<{ refreshToken?: string }>(integ.id))?.refreshToken).toBeUndefined();
  });

  it("marks a send as failed (not retried) when the mailbox connection was revoked", async () => {
    const u = await createTestUser(`revoked-${randomBytes(4).toString("hex")}@example.com`);
    created.push(u.id);
    const { saveIntegration } = await import("@server/channels/integrations");
    await saveIntegration(
      u.id,
      "email",
      "live",
      { provider: "oauth", oauthProvider: "google", fromEmail: "x@gmail.test", smtpHost: "127.0.0.1", smtpPort, smtpSecure: false, smtpUser: "x@gmail.test" },
      { refreshToken: "rt-never-issued" },
    );
    const f = await createFollowup(u.id, createFollowupSchema.parse({ contactName: "Sam", email: "sam@client.test", channels: ["email"], initialMessage: "Hello", intervalMinutes: 60 }));
    const p = await processFollowup(f.id);
    if (p.outcome !== "sent") throw new Error("expected sent");
    expect(await deliverMessage(p.messageIds[0])).toBe("failed");
    const [m] = await sql<Message[]>`select * from messages where id = ${p.messageIds[0]}`;
    expect(m.status).toBe("failed");
    expect(m.error_message).toMatch(/reconnect the mailbox/i);
    expect(m.next_retry_at).toBeNull();
  });
});
