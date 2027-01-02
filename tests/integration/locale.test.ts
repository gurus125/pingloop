import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "@server/app";
import { sql, closeSql } from "@server/db";

let app: FastifyInstance;
const email = `hindi-${Date.now()}@example.com`;

beforeAll(async () => {
  app = await buildApp();
});
afterAll(async () => {
  await sql`delete from users where email = ${email}`;
  await app.close();
  await closeSql();
});

describe("language preference (A11Y-05)", () => {
  it("keeps the language chosen at sign-up and lets the user change it", async () => {
    const r = await app.inject({
      method: "POST",
      url: "/api/auth/register",
      payload: { email, password: "Correct-Horse-9", name: "Asha", locale: "hi" },
      remoteAddress: "10.71.0.1",
    });
    expect(r.statusCode).toBe(201);
    const cookie = `pl_session=${r.cookies.find((c) => c.name === "pl_session")!.value}`;
    const me = await app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie } });
    expect(me.json().profile.locale).toBe("hi");

    const put = (locale: string) =>
      app.inject({ method: "PUT", url: "/api/profile/locale", headers: { cookie, origin: "http://localhost:3000" }, payload: { locale } });
    expect((await put("en")).statusCode).toBe(200);
    const [p] = await sql<{ locale: string }[]>`select p.locale from profiles p join users u on u.id = p.id where u.email = ${email}`;
    expect(p.locale).toBe("en");
    expect((await put("fr")).statusCode).toBe(422); // validation errors are 422 across the API
    expect((await app.inject({ method: "PUT", url: "/api/profile/locale", payload: { locale: "hi" } })).statusCode).toBe(401);
  });

  it("defaults to English when no language is sent", async () => {
    const e2 = `en-${Date.now()}@example.com`;
    const r = await app.inject({ method: "POST", url: "/api/auth/register", payload: { email: e2, password: "Correct-Horse-9" }, remoteAddress: "10.71.0.2" });
    expect(r.statusCode).toBe(201);
    const [p] = await sql<{ locale: string }[]>`select p.locale from profiles p join users u on u.id = p.id where u.email = ${e2}`;
    expect(p.locale).toBe("en");
    await sql`delete from users where email = ${e2}`;
  });
});
