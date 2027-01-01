import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import rateLimit from "@fastify/rate-limit";
import { ZodError } from "zod";
import { env } from "./env";
import { HttpError } from "./data/followups";
import { getSession, type SessionInfo } from "./auth/sessions";
import { createRedis, redisAvailable } from "./engine/queue";
import authRoutes from "./routes/auth";
import followupRoutes from "./routes/followups";
import contactRoutes from "./routes/contacts";
import miscRoutes from "./routes/misc";
import integrationRoutes from "./routes/integrations";
import webhookRoutes from "./routes/webhooks";
import cronRoutes from "./routes/cron";

declare module "fastify" {
  interface FastifyRequest {
    rawBody?: string;
    auth?: SessionInfo;
    authVia?: "cookie" | "bearer";
  }
}

/** Origins allowed to make credentialed, state-changing requests. */
export function allowedOrigins(): Set<string> {
  const set = new Set<string>();
  const add = (u: string) => {
    try {
      set.add(new URL(u).origin);
    } catch {
      /* ignore */
    }
  };
  add(env.appUrl);
  env.corsOrigins.forEach(add);
  // Capacitor WebView origins (connect-screen mode / bundled pages)
  ["https://localhost", "capacitor://localhost", "http://localhost"].forEach(add);
  if (!env.isProd) ["http://localhost:3000", "http://127.0.0.1:3000"].forEach(add);
  return set;
}

export function bearerOrCookie(req: FastifyRequest): { token: string | undefined; via: "cookie" | "bearer" } {
  const h = req.headers.authorization;
  if (h && /^bearer\s+/i.test(h)) return { token: h.replace(/^bearer\s+/i, "").trim(), via: "bearer" };
  return { token: req.cookies?.[env.sessionCookie], via: "cookie" };
}

/** preHandler for protected routes. */
export async function authenticate(req: FastifyRequest) {
  const { token, via } = bearerOrCookie(req);
  const session = await getSession(token);
  if (!session) throw new HttpError(401, "Not signed in");
  // CSRF: cookie-authenticated writes must come from one of our origins.
  if (via === "cookie" && !["GET", "HEAD", "OPTIONS"].includes(req.method)) {
    const origin = req.headers.origin;
    if (origin && !allowedOrigins().has(origin)) throw new HttpError(403, "Cross-site request blocked");
  }
  req.auth = session;
  req.authVia = via;
}

export function userId(req: FastifyRequest): string {
  if (!req.auth) throw new HttpError(401, "Not signed in");
  return req.auth.user.id;
}

export function setSessionCookie(reply: FastifyReply, token: string, expiresAt: Date) {
  reply.setCookie(env.sessionCookie, token, {
    httpOnly: true,
    secure: env.cookieSecure,
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
  });
}

export function clearSessionCookie(reply: FastifyReply) {
  reply.clearCookie(env.sessionCookie, { path: "/", httpOnly: true, secure: env.cookieSecure, sameSite: "lax" });
}

export async function buildApp(opts: { logger?: boolean } = {}): Promise<FastifyInstance> {
  const app = Fastify({
    logger: opts.logger ? { level: env.isProd ? "info" : "warn" } : false,
    trustProxy: true,
    bodyLimit: 1024 * 1024,
  });

  // JSON parser that keeps the raw body (needed for Meta/Resend signature checks).
  app.removeContentTypeParser("application/json");
  app.addContentTypeParser("application/json", { parseAs: "string" }, (req, body, done) => {
    const raw = typeof body === "string" ? body : body.toString("utf8");
    req.rawBody = raw;
    if (!raw) return done(null, {});
    try {
      done(null, JSON.parse(raw));
    } catch {
      done(new HttpError(400, "Invalid JSON body"), undefined);
    }
  });

  await app.register(cookie);
  await app.register(cors, {
    origin: (origin, cb) => cb(null, !origin || allowedOrigins().has(origin)),
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
  });
  await app.register(rateLimit, {
    global: true,
    max: 600,
    timeWindow: "1 minute",
    ...(redisAvailable() ? { redis: createRedis(false) } : {}),
    skipOnError: true,
    allowList: (req) => req.url.startsWith("/api/webhooks/") || req.url === "/api/health",
  });

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof HttpError) return reply.status(err.status).send({ error: err.message, details: err.details });
    if (err instanceof ZodError) {
      const fieldErrors: Record<string, string> = {};
      for (const issue of err.issues) {
        const key = issue.path.join(".") || "_";
        if (!fieldErrors[key]) fieldErrors[key] = issue.message;
      }
      return reply.status(422).send({ error: Object.values(fieldErrors)[0] ?? "Invalid input", fieldErrors });
    }
    const e = err as { statusCode?: number; message?: string };
    if (e.statusCode === 429) return reply.status(429).send({ error: "Too many requests. Slow down and try again shortly." });
    if (e.statusCode && e.statusCode < 500) return reply.status(e.statusCode).send({ error: e.message });
    app.log.error(err);
    console.error("[api] unhandled error", err);
    return reply.status(500).send({ error: "Something went wrong" });
  });
  app.setNotFoundHandler((_req, reply) => reply.status(404).send({ error: "Not found" }));

  await app.register(authRoutes, { prefix: "/api/auth" });
  await app.register(webhookRoutes, { prefix: "/api/webhooks" });
  await app.register(cronRoutes, { prefix: "/api/cron" });
  await app.register(async (protectedApp) => {
    protectedApp.addHook("preHandler", authenticate);
    await protectedApp.register(followupRoutes, { prefix: "/api/followups" });
    await protectedApp.register(contactRoutes, { prefix: "/api/contacts" });
    await protectedApp.register(integrationRoutes, { prefix: "/api/integrations" });
    await protectedApp.register(miscRoutes, { prefix: "/api" });
  });
  // Public health check (registered outside the protected scope).
  const { healthHandler } = await import("./routes/misc");
  app.get("/api/health", healthHandler);

  return app;
}
