import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { FastifyInstance, LightMyRequestResponse } from "fastify";
import { buildApp } from "@server/app";
import { sql, closeSql } from "@server/db";
import { outbox } from "@server/mailer";
import { sessionCookieName } from "@shared/cookie";

let app: FastifyInstance;
const emails: string[] = [];
const newEmail = () => {
  const e = `auth-${Math.random().toString(36).slice(2, 10)}@example.com`;
  emails.push(e);
  return e;
};
const PW = "Correct-Horse-9";
const newEmail_ = () => newEmail();

function cookieFrom(res: LightMyRequestResponse): string {
  const c = res.cookies.find((x) => x.name === "pl_session");
  if (!c) throw new Error("no session cookie");
  return `pl_session=${c.value}`;
}

async function register(email = newEmail(), password = PW) {
  // Unique client IP per registration so the per-IP auth rate limit doesn't interfere.
  const remoteAddress = `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
  const res = await app.inject({ method: "POST", url: "/api/auth/register", payload: { email, password, name: "Tester" }, remoteAddress });
  return { res, email, cookie: res.statusCode === 201 ? cookieFrom(res) : "" };
}

beforeAll(async () => {
  app = await buildApp();
});
afterAll(async () => {
  if (emails.length) await sql`delete from users where email in ${sql(emails)}`;
  await app.close();
  await closeSql();
});

describe("registration & sessions", () => {
  it("registers, sets an httpOnly session cookie and returns the profile from /me", async () => {
    const { res, email, cookie } = await register();
    expect(res.statusCode).toBe(201);
    const c = res.cookies.find((x) => x.name === "pl_session")!;
    expect(c.httpOnly).toBe(true);
    expect(c.sameSite).toBe("Lax");
    expect(res.json().token).toBeUndefined(); // browsers never see the token
    const me = await app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie } });
    expect(me.statusCode).toBe(200);
    expect(me.json()).toMatchObject({ user: { email }, profile: { full_name: "Tester", timezone: "UTC" } });
    // Password is stored hashed with scrypt, never in clear text.
    const [u] = await sql<{ password_hash: string }[]>`select password_hash from users where email = ${email}`;
    expect(u.password_hash.startsWith("scrypt$")).toBe(true);
    expect(u.password_hash).not.toContain(PW);
  });

  it("sends a verification email and verifies with the link token", async () => {
    const { email, cookie } = await register();
    await new Promise((r) => setTimeout(r, 100));
    const mail = [...outbox].reverse().find((m) => m.to === email && /Confirm/.test(m.subject))!;
    expect(mail).toBeTruthy();
    const token = decodeURIComponent(mail.text.match(/token=([^\s]+)/)![1]);
    expect((await app.inject({ method: "POST", url: "/api/auth/verify-email", payload: { token } })).statusCode).toBe(200);
    const me = await app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie } });
    expect(me.json().user.email_verified_at).not.toBeNull();
    // single use
    expect((await app.inject({ method: "POST", url: "/api/auth/verify-email", payload: { token } })).statusCode).toBe(400);
  });

  it("rejects duplicate emails (case-insensitive) and weak passwords", async () => {
    const { email } = await register();
    const dup = await app.inject({ method: "POST", url: "/api/auth/register", payload: { email: email.toUpperCase(), password: PW }, remoteAddress: "10.251.0.1" });
    expect(dup.statusCode).toBe(409);
    const weak = await app.inject({ method: "POST", url: "/api/auth/register", payload: { email: newEmail(), password: "short" }, remoteAddress: "10.251.0.2" });
    expect(weak.statusCode).toBe(422);
    const bad = await app.inject({ method: "POST", url: "/api/auth/register", payload: { email: "nope", password: PW }, remoteAddress: "10.251.0.3" });
    expect(bad.statusCode).toBe(422);
  });

  it("logs in with the right password only, and supports Bearer tokens for native clients", async () => {
    const { email } = await register();
    const wrong = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email, password: "Wrong-pass-1" } });
    expect(wrong.statusCode).toBe(401);
    const unknown = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: "ghost@example.com", password: PW } });
    expect(unknown.statusCode).toBe(401);
    expect(unknown.json().error).toBe(wrong.json().error); // no account enumeration
    const ok = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email, password: PW, returnToken: true } });
    expect(ok.statusCode).toBe(200);
    const token = ok.json().token as string;
    expect(token.length).toBeGreaterThan(30);
    const me = await app.inject({ method: "GET", url: "/api/auth/me", headers: { authorization: `Bearer ${token}` } });
    expect(me.statusCode).toBe(200);
    // Only the hash is stored.
    const [s] = await sql`select 1 from sessions where token_hash = ${token}`;
    expect(s).toBeUndefined();
  });

  it("logout invalidates the session server-side", async () => {
    const { cookie } = await register();
    expect((await app.inject({ method: "POST", url: "/api/auth/logout", headers: { cookie } })).statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie } })).statusCode).toBe(401);
  });

  it("locks the account after repeated failures", async () => {
    const { email } = await register();
    for (let i = 0; i < 10; i++) await app.inject({ method: "POST", url: "/api/auth/login", payload: { email, password: "Wrong-pass-1" }, remoteAddress: `10.0.0.${i}` });
    const locked = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email, password: PW }, remoteAddress: "10.0.1.1" });
    expect(locked.statusCode).toBe(429);
  });

  it("rate-limits login attempts per IP", async () => {
    let last = 0;
    for (let i = 0; i < 12; i++) {
      last = (await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: "ghost@example.com", password: "x" }, remoteAddress: "10.9.9.9" })).statusCode;
    }
    expect(last).toBe(429);
  });
});

describe("password reset & change", () => {
  it("emails a single-use reset link that signs out every other session", async () => {
    const { email, cookie: oldCookie } = await register();
    const before = outbox.length;
    const res = await app.inject({ method: "POST", url: "/api/auth/forgot-password", payload: { email }, remoteAddress: "10.2.0.1" });
    expect(res.statusCode).toBe(200);
    const mail = outbox.slice(before).find((m) => m.to === email && /Reset/.test(m.subject))!;
    expect(mail.subject).toMatch(/Reset/);
    const token = decodeURIComponent(mail.text.match(/reset-password\?token=([^\s]+)/)![1]);

    // Also delivered over real SMTP to Mailpit.
    const mp = await (await fetch(`${process.env.MAILPIT_URL ?? "http://127.0.0.1:8025"}/api/v1/search?query=${encodeURIComponent("to:" + email)}`)).json();
    expect(mp.messages.some((m: { Subject: string }) => /Reset/.test(m.Subject))).toBe(true);

    const reset = await app.inject({ method: "POST", url: "/api/auth/reset-password", payload: { token, password: "Brand-New-Pass-7" }, remoteAddress: "10.2.0.2" });
    expect(reset.statusCode).toBe(200);
    const newCookie = cookieFrom(reset);
    expect((await app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie: oldCookie } })).statusCode).toBe(401);
    expect((await app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie: newCookie } })).statusCode).toBe(200);
    // Token can't be reused; old password no longer works; new one does.
    expect((await app.inject({ method: "POST", url: "/api/auth/reset-password", payload: { token, password: "Another-Pass-8" }, remoteAddress: "10.2.0.3" })).statusCode).toBe(400);
    expect((await app.inject({ method: "POST", url: "/api/auth/login", payload: { email, password: PW }, remoteAddress: "10.2.0.4" })).statusCode).toBe(401);
    expect((await app.inject({ method: "POST", url: "/api/auth/login", payload: { email, password: "Brand-New-Pass-7" }, remoteAddress: "10.2.0.5" })).statusCode).toBe(200);
  });

  it("answers forgot-password identically for unknown emails", async () => {
    const res = await app.inject({ method: "POST", url: "/api/auth/forgot-password", payload: { email: "nobody-here@example.com" }, remoteAddress: "10.2.1.1" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true });
  });

  it("changes the password only with the current one", async () => {
    const { email, cookie } = await register();
    const bad = await app.inject({ method: "POST", url: "/api/auth/change-password", headers: { cookie }, payload: { currentPassword: "nope-nope-1", newPassword: "Changed-Pass-3" } });
    expect(bad.statusCode).toBe(401);
    const ok = await app.inject({ method: "POST", url: "/api/auth/change-password", headers: { cookie }, payload: { currentPassword: PW, newPassword: "Changed-Pass-3" } });
    expect(ok.statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie } })).statusCode).toBe(200); // this device stays in
    expect((await app.inject({ method: "POST", url: "/api/auth/login", payload: { email, password: "Changed-Pass-3" }, remoteAddress: "10.3.0.1" })).statusCode).toBe(200);
  });
});

describe("email change and security emails", () => {
  it("changes the sign-in email only after the new address is confirmed", async () => {
    const { email, cookie } = await register();
    const newEmail = newEmail_();
    const bad = await app.inject({ method: "POST", url: "/api/auth/change-email", headers: { cookie }, payload: { email: newEmail, password: "wrong-pass-1" } });
    expect(bad.statusCode).toBe(401);
    const before = outbox.length;
    const res = await app.inject({ method: "POST", url: "/api/auth/change-email", headers: { cookie }, payload: { email: newEmail, password: PW }, remoteAddress: "10.4.0.1" });
    expect(res.statusCode).toBe(200);
    const sent = outbox.slice(before);
    const confirm = sent.find((m) => m.to === newEmail)!;
    expect(sent.some((m) => m.to === email && /Email change requested/.test(m.subject))).toBe(true); // heads-up to the old address
    // Not changed yet
    expect((await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: newEmail, password: PW }, remoteAddress: "10.4.0.2" })).statusCode).toBe(401);
    const token = decodeURIComponent(confirm.text.match(/token=([^&\s]+)/)![1]);
    expect((await app.inject({ method: "POST", url: "/api/auth/verify-email", payload: { token, change: true }, remoteAddress: "10.4.0.3" })).statusCode).toBe(200);
    expect((await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: newEmail, password: PW }, remoteAddress: "10.4.0.4" })).statusCode).toBe(200);
    expect((await app.inject({ method: "POST", url: "/api/auth/login", payload: { email, password: PW }, remoteAddress: "10.4.0.5" })).statusCode).toBe(401);
  });

  it("emails on password change and on sign-in from a new device", async () => {
    const { email, cookie } = await register();
    let before = outbox.length;
    await app.inject({ method: "POST", url: "/api/auth/change-password", headers: { cookie }, payload: { currentPassword: PW, newPassword: "Another-Good-Pass-5" } });
    expect(outbox.slice(before).some((m) => m.to === email && /password was changed/.test(m.subject))).toBe(true);
    before = outbox.length;
    await app.inject({ method: "POST", url: "/api/auth/login", payload: { email, password: "Another-Good-Pass-5" }, headers: { "user-agent": "Mozilla/5.0 (Brand New Phone)" }, remoteAddress: "10.4.1.1" });
    await new Promise((r) => setTimeout(r, 50));
    expect(outbox.slice(before).some((m) => m.to === email && /New sign-in/.test(m.subject))).toBe(true);
    // Same device again → no second alert
    before = outbox.length;
    await app.inject({ method: "POST", url: "/api/auth/login", payload: { email, password: "Another-Good-Pass-5" }, headers: { "user-agent": "Mozilla/5.0 (Brand New Phone)" }, remoteAddress: "10.4.1.2" });
    await new Promise((r) => setTimeout(r, 50));
    expect(outbox.slice(before).some((m) => m.to === email && /New sign-in/.test(m.subject))).toBe(false);
  });

  it("uses the __Host- cookie prefix over https", () => {
    expect(sessionCookieName({ APP_URL: "https://app.example.com" })).toBe("__Host-pl_session");
    expect(sessionCookieName({ APP_URL: "http://localhost:3000" })).toBe("pl_session");
    expect(sessionCookieName({ APP_URL: "https://x", SESSION_COOKIE_NAME: "custom" })).toBe("custom");
  });
});

describe("magic-link sign-in", () => {
  it("emails a single-use link that signs in, and answers identically for unknown emails", async () => {
    const { email } = await register();
    const before = outbox.length;
    expect((await app.inject({ method: "POST", url: "/api/auth/magic-link", payload: { email }, remoteAddress: "10.5.0.1" })).json()).toEqual({ ok: true });
    expect((await app.inject({ method: "POST", url: "/api/auth/magic-link", payload: { email: "nobody-zz@example.com" }, remoteAddress: "10.5.0.2" })).json()).toEqual({ ok: true });
    const mail = outbox.slice(before).find((m) => m.to === email && /sign-in link/.test(m.subject))!;
    const token = decodeURIComponent(mail.text.match(/magic-link\?token=([^\s]+)/)![1]);
    const ok = await app.inject({ method: "POST", url: "/api/auth/magic-link/verify", payload: { token }, remoteAddress: "10.5.0.3" });
    expect(ok.statusCode).toBe(200);
    const cookie = cookieFrom(ok);
    expect((await app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie } })).json().user.email_verified_at).not.toBeNull();
    expect((await app.inject({ method: "POST", url: "/api/auth/magic-link/verify", payload: { token }, remoteAddress: "10.5.0.4" })).statusCode).toBe(400);
  });
});

describe("personal API tokens", () => {
  it("are shown once, scoped, can't manage the account, and can be revoked", async () => {
    const { cookie } = await register();
    const ro = await app.inject({ method: "POST", url: "/api/auth/tokens", headers: { cookie }, payload: { name: "Reporting" } });
    expect(ro.statusCode).toBe(201);
    const roToken = ro.json().token as string;
    expect(roToken).toMatch(/^plt_/);
    const bearer = (t: string) => ({ authorization: `Bearer ${t}` });
    expect((await app.inject({ method: "GET", url: "/api/followups", headers: bearer(roToken) })).statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url: "/api/auth/me", headers: bearer(roToken) })).statusCode).toBe(200);
    expect((await app.inject({ method: "POST", url: "/api/contacts", headers: bearer(roToken), payload: { name: "X", phone: "+14155550177" } })).statusCode).toBe(403);
    const rw = await app.inject({ method: "POST", url: "/api/auth/tokens", headers: { cookie }, payload: { name: "Zapier", scopes: ["write"] } });
    const rwToken = rw.json().token as string;
    expect((await app.inject({ method: "POST", url: "/api/contacts", headers: bearer(rwToken), payload: { name: "Via token", phone: "+14155550178" } })).statusCode).toBe(201);
    // Never allowed: account management with a token.
    for (const [method, url, payload] of [
      ["POST", "/api/auth/change-password", { currentPassword: PW, newPassword: "Hijack-Pass-1" }],
      ["POST", "/api/auth/tokens", { name: "escalate" }],
      ["DELETE", "/api/auth/account", { password: PW }],
      ["POST", "/api/auth/mfa/setup", {}],
    ] as const) {
      expect((await app.inject({ method, url, headers: bearer(rwToken), payload })).statusCode, url).toBe(403);
    }
    const list = await app.inject({ method: "GET", url: "/api/auth/tokens", headers: { cookie } });
    expect(list.body).not.toContain(rwToken);
    const id = list.json().items.find((t: { name: string }) => t.name === "Zapier").id;
    await app.inject({ method: "DELETE", url: `/api/auth/tokens/${id}`, headers: { cookie } });
    expect((await app.inject({ method: "GET", url: "/api/followups", headers: bearer(rwToken) })).statusCode).toBe(401);
  });
});

describe("authorization", () => {
  it("protects every API route", async () => {
    for (const url of ["/api/followups", "/api/contacts", "/api/messages", "/api/dashboard", "/api/integrations", "/api/profile"]) {
      expect((await app.inject({ method: "GET", url })).statusCode, url).toBe(401);
    }
  });

  it("blocks cookie-authenticated writes from foreign origins (CSRF)", async () => {
    const { cookie } = await register();
    const res = await app.inject({
      method: "POST",
      url: "/api/contacts",
      headers: { cookie, origin: "https://evil.example" },
      payload: { name: "X", phone: "+14155550199" },
    });
    expect(res.statusCode).toBe(403);
    const ok = await app.inject({ method: "POST", url: "/api/contacts", headers: { cookie, origin: "http://localhost:3000" }, payload: { name: "X", phone: "+14155550199" } });
    expect(ok.statusCode).toBe(201);
  });

  it("isolates data between users", async () => {
    const a = await register();
    const b = await register();
    const created = await app.inject({
      method: "POST",
      url: "/api/followups",
      headers: { cookie: a.cookie },
      payload: { contactName: "Private", phone: "+919800011122", channels: ["whatsapp"], initialMessage: "secret", intervalMinutes: 60 },
    });
    expect(created.statusCode).toBe(201);
    const id = created.json().followup.id;
    expect((await app.inject({ method: "GET", url: `/api/followups/${id}`, headers: { cookie: a.cookie } })).statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url: `/api/followups/${id}`, headers: { cookie: b.cookie } })).statusCode).toBe(404);
    expect((await app.inject({ method: "POST", url: `/api/followups/${id}/actions`, headers: { cookie: b.cookie }, payload: { action: "cancel" } })).statusCode).toBe(404);
    expect((await app.inject({ method: "DELETE", url: `/api/followups/${id}`, headers: { cookie: b.cookie } })).statusCode).toBe(404);
    const list = await app.inject({ method: "GET", url: "/api/followups?filter=all", headers: { cookie: b.cookie } });
    expect(list.json().items).toHaveLength(0);
  });

  it("deletes an account and all of its data", async () => {
    const { email, cookie } = await register();
    await app.inject({ method: "POST", url: "/api/contacts", headers: { cookie }, payload: { name: "Gone", email: "gone@example.com" } });
    const res = await app.inject({ method: "DELETE", url: "/api/auth/account", headers: { cookie }, payload: { password: PW } });
    expect(res.statusCode).toBe(200);
    const [u] = await sql`select 1 from users where email = ${email}`;
    expect(u).toBeUndefined();
  });
});
