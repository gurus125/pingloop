import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "@server/app";
import { sql, closeSql } from "@server/db";
import { totpAt, verifyTotp, base32Encode, currentStep } from "@server/auth/totp";
import { createTestUser, deleteTestUser } from "../helpers";

let app: FastifyInstance;
let user: { id: string; email: string; password: string };
let ip = 0;
const nextIp = () => `10.33.${Math.floor(++ip / 250)}.${ip % 250}`;

async function login() {
  return app.inject({ method: "POST", url: "/api/auth/login", payload: { email: user.email, password: user.password }, remoteAddress: nextIp() });
}

beforeAll(async () => {
  app = await buildApp();
  user = await createTestUser();
});
afterAll(async () => {
  await deleteTestUser(user.id);
  await app.close();
  await closeSql();
});

describe("TOTP primitives", () => {
  it("matches the RFC 6238 SHA-1 test vector", () => {
    const secret = base32Encode(Buffer.from("12345678901234567890"));
    expect(totpAt(secret, Math.floor(59 / 30))).toBe("287082"); // RFC: 94287082 (8 digits)
    expect(totpAt(secret, Math.floor(1111111109 / 30))).toBe("081804"); // RFC: 07081804
    expect(verifyTotp(secret, "287082", 59_000)).toBe(1);
    expect(verifyTotp(secret, "000000", 59_000)).toBeNull();
  });
});

describe("two-factor login flow", () => {
  it("enables 2FA, then requires a code at login, rejects replays, accepts a recovery code once, and can be disabled", async () => {
    const first = await login();
    const cookie = `pl_session=${first.cookies.find((c) => c.name === "pl_session")!.value}`;
    const setup = await app.inject({ method: "POST", url: "/api/auth/mfa/setup", headers: { cookie } });
    const { secret, qrSvg, otpauthUri } = setup.json();
    expect(qrSvg).toContain("<svg");
    expect(otpauthUri).toMatch(/^otpauth:\/\/totp\/PingLoop:/);
    expect((await app.inject({ method: "POST", url: "/api/auth/mfa/enable", headers: { cookie }, payload: { code: "000000" } })).statusCode).toBe(422);
    const enable = await app.inject({ method: "POST", url: "/api/auth/mfa/enable", headers: { cookie }, payload: { code: totpAt(secret, currentStep() - 1) } });
    expect(enable.statusCode).toBe(200);
    const recovery: string[] = enable.json().recoveryCodes;
    expect(recovery).toHaveLength(10);
    const [stored] = await sql<{ totp_secret_encrypted: string }[]>`select totp_secret_encrypted from users where id = ${user.id}`;
    expect(stored.totp_secret_encrypted).not.toContain(secret); // encrypted at rest

    // Password alone no longer signs in.
    const step1 = await login();
    expect(step1.statusCode).toBe(200);
    expect(step1.cookies.find((c) => c.name === "pl_session")).toBeUndefined();
    const { mfaRequired, mfaChallenge } = step1.json();
    expect(mfaRequired).toBe(true);
    const code = totpAt(secret, currentStep());
    const ok = await app.inject({ method: "POST", url: "/api/auth/login/mfa", payload: { mfaChallenge, code }, remoteAddress: nextIp() });
    expect(ok.statusCode).toBe(200);
    expect(ok.cookies.find((c) => c.name === "pl_session")).toBeTruthy();
    // Same code can't be replayed.
    const replay = await app.inject({ method: "POST", url: "/api/auth/login/mfa", payload: { mfaChallenge: (await login()).json().mfaChallenge, code }, remoteAddress: nextIp() });
    expect(replay.statusCode).toBe(401);
    // Tampered challenge rejected.
    const bad = await app.inject({ method: "POST", url: "/api/auth/login/mfa", payload: { mfaChallenge: mfaChallenge.replace(/.$/, mfaChallenge.endsWith("A") ? "B" : "A"), code }, remoteAddress: nextIp() });
    expect(bad.statusCode).toBe(401);
    // Recovery code works exactly once.
    const r1 = await app.inject({ method: "POST", url: "/api/auth/login/mfa", payload: { mfaChallenge: (await login()).json().mfaChallenge, recoveryCode: recovery[0] }, remoteAddress: nextIp() });
    expect(r1.statusCode).toBe(200);
    const r2 = await app.inject({ method: "POST", url: "/api/auth/login/mfa", payload: { mfaChallenge: (await login()).json().mfaChallenge, recoveryCode: recovery[0] }, remoteAddress: nextIp() });
    expect(r2.statusCode).toBe(401);
    const status = await app.inject({ method: "GET", url: "/api/auth/mfa", headers: { cookie } });
    expect(status.json()).toEqual({ enabled: true, recoveryCodesLeft: 9 });

    // Disable needs password + a valid code.
    expect((await app.inject({ method: "POST", url: "/api/auth/mfa/disable", headers: { cookie }, payload: { password: "wrong-pass-1", code: recovery[1] } })).statusCode).toBe(401);
    expect((await app.inject({ method: "POST", url: "/api/auth/mfa/disable", headers: { cookie }, payload: { password: user.password, code: recovery[1] } })).statusCode).toBe(200);
    const plain = await login();
    expect(plain.cookies.find((c) => c.name === "pl_session")).toBeTruthy();
  });

  it("locks the account after repeated wrong codes", async () => {
    const first = await login();
    const cookie = `pl_session=${first.cookies.find((c) => c.name === "pl_session")!.value}`;
    const { secret } = (await app.inject({ method: "POST", url: "/api/auth/mfa/setup", headers: { cookie } })).json();
    await app.inject({ method: "POST", url: "/api/auth/mfa/enable", headers: { cookie }, payload: { code: totpAt(secret, currentStep()) } });
    const challenge = (await login()).json().mfaChallenge;
    let last = 0;
    for (let i = 0; i < 10; i++) last = (await app.inject({ method: "POST", url: "/api/auth/login/mfa", payload: { mfaChallenge: challenge, code: "123456" }, remoteAddress: nextIp() })).statusCode;
    expect(last).toBe(401);
    const locked = await app.inject({ method: "POST", url: "/api/auth/login/mfa", payload: { mfaChallenge: challenge, code: totpAt(secret, currentStep() + 1) }, remoteAddress: nextIp() });
    expect(locked.statusCode).toBe(429);
    await sql`update users set totp_enabled_at = null, totp_secret_encrypted = null, failed_logins = 0, locked_until = null where id = ${user.id}`;
  });
});
