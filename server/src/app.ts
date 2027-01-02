import Fastify, { type FastifyBaseLogger, type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import { randomUUID } from "node:crypto";
import { logger } from "./logger";
import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import rateLimit from "@fastify/rate-limit";
import { ZodError } from "zod";
import { env } from "./env";
import { HttpError } from "./data/followups";
import { getSession, getApiToken, type SessionInfo } from "./auth/sessions";
import { sha256 } from "./auth/tokens";
import { createRedis, redisAvailable } from "./engine/queue";
import authRoutes from "./routes/auth";
import followupRoutes from "./routes/followups";
import contactRoutes from "./routes/contacts";
import miscRoutes from "./routes/misc";
import integrationRoutes from "./routes/integrations";
import webhookRoutes from "./routes/webhooks";
import cronRoutes from "./routes/cron";
import publicRoutes from "./routes/public";
import suppressionRoutes from "./routes/suppressions";
import webhookEndpointRoutes from "./routes/webhook-endpoints";
import oauthRoutes from "./routes/oauth";
import attachmentRoutes from "./routes/attachments";
import { registerMetrics } from "./metrics";
import { alertError } from "./alerts";
import { openApiDocument } from "./openapi";

declare module "fastify" {
  interface FastifyRequest {
    rawBody?: string;
    auth?: SessionInfo;
    authVia?: "cookie" | "bearer" | "token";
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

/**
 * Rate-limit key: the session (hashed) when present, otherwise the client IP. Lets per-route
 * limits apply per user even behind shared NATs.
 */
export function rateKey(req: FastifyRequest): string {
  const { token } = bearerOrCookie(req);
  return token ? `s:${sha256(token).slice(0, 32)}` : `ip:${req.ip}`;
}

/** preHandler for protected routes. */
export async function authenticate(req: FastifyRequest) {
  const { token, via } = bearerOrCookie(req);
  // Personal API tokens: scoped, and never allowed to manage the account itself.
  if (via === "bearer" && token?.startsWith("plt_")) {
    const pat = await getApiToken(token);
    if (!pat) throw new HttpError(401, "Invalid or expired API token");
    const path = req.url.split("?")[0];
    if (path.startsWith("/api/auth/") && !(req.method === "GET" && path === "/api/auth/me")) throw new HttpError(403, "API tokens can't manage the account");
    if (req.method !== "GET" && req.method !== "HEAD" && !pat.scopes.includes("write")) throw new HttpError(403, "This API token is read-only");
    req.auth = pat;
    req.authVia = "token";
    return;
  }
  const session = await getSession(token);
  if (!session) throw new HttpError(401, "Not signed in");
  // CSRF: cookie-authenticated writes must come from one of our origins. Browsers send Origin
  // on every cross-origin POST; Sec-Fetch-Site catches the remaining cases. Bearer-token
  // clients aren't exposed to CSRF (the token isn't sent automatically).
  if (via === "cookie" && !["GET", "HEAD", "OPTIONS"].includes(req.method)) {
    const origin = req.headers.origin;
    const site = req.headers["sec-fetch-site"];
    if (origin && !allowedOrigins().has(origin)) throw new HttpError(403, "Cross-site request blocked");
    if (!origin && site === "cross-site") throw new HttpError(403, "Cross-site request blocked");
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
    ...(opts.logger ? { loggerInstance: logger.child({ component: "api" }) as unknown as FastifyBaseLogger } : { logger: false }),
    disableRequestLogging: false,
    trustProxy: true,
    bodyLimit: 256 * 1024, // per-route overrides where larger bodies are legitimate
    requestIdHeader: false,
    // Accept a well-formed upstream request id (proxy/load balancer) or mint one.
    genReqId: (req) => {
      const h = req.headers["x-request-id"];
      return typeof h === "string" && /^[A-Za-z0-9._:-]{8,80}$/.test(h) ? h : randomUUID();
    },
  });

  // Slow-request log (PERF-03). DB-level: set log_min_duration_statement on Postgres.
  const slowMs = Number(process.env.SLOW_REQUEST_MS ?? 1000);
  app.addHook("onResponse", async (req, reply) => {
    if (reply.elapsedTime > slowMs) logger.warn({ requestId: req.id, route: req.routeOptions?.url, ms: Math.round(reply.elapsedTime), status: reply.statusCode }, "slow request");
  });

  // Security + caching headers on every API response.
  app.addHook("onSend", async (req, reply, payload) => {
    reply.header("x-request-id", req.id);
    reply.header("x-content-type-options", "nosniff");
    reply.header("x-frame-options", "DENY");
    reply.header("referrer-policy", "no-referrer");
    reply.header("cross-origin-resource-policy", "same-site");
    reply.header("permissions-policy", "camera=(), microphone=(), geolocation=()");
    if (env.appUrl.startsWith("https://")) reply.header("strict-transport-security", "max-age=63072000; includeSubDomains");
    // User data and auth responses must never be cached by browsers or proxies.
    if (!reply.hasHeader("cache-control")) reply.header("cache-control", "no-store");
    return payload;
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
    allowList: (req) => req.url.startsWith("/api/webhooks/") || /^\/(api\/)?(health|healthz|readyz|metrics)(\?|$)/.test(req.url),
  });

  app.setErrorHandler((err, req, reply) => {
    const requestId = req.id;
    if (err instanceof HttpError) return reply.status(err.status).send({ error: err.message, details: err.details, requestId });
    if (err instanceof ZodError) {
      const fieldErrors: Record<string, string> = {};
      for (const issue of err.issues) {
        const key = issue.path.join(".") || "_";
        if (!fieldErrors[key]) fieldErrors[key] = issue.message;
      }
      return reply.status(422).send({ error: Object.values(fieldErrors)[0] ?? "Invalid input", fieldErrors, requestId });
    }
    const e = err as { statusCode?: number; message?: string };
    if (e.statusCode === 429) return reply.status(429).send({ error: "Too many requests. Slow down and try again shortly.", requestId });
    if (e.statusCode === 413) return reply.status(413).send({ error: "Request body is too large.", requestId });
    if (e.statusCode && e.statusCode < 500) return reply.status(e.statusCode).send({ error: e.message, requestId });
    logger.error({ err, requestId, url: req.url, method: req.method }, "unhandled error");
    alertError("api", err, { requestId, route: `${req.method} ${req.routeOptions?.url ?? req.url}` });
    return reply.status(500).send({ error: "Something went wrong", requestId });
  });
  app.setNotFoundHandler((req, reply) => reply.status(404).send({ error: "Not found", requestId: req.id }));

  registerMetrics(app);
  await app.register(authRoutes, { prefix: "/api/auth" });
  await app.register(webhookRoutes, { prefix: "/api/webhooks" });
  await app.register(cronRoutes, { prefix: "/api/cron" });
  await app.register(publicRoutes, { prefix: "/api" });
  await app.register(oauthRoutes, { prefix: "/api/oauth" });
  await app.register(async (protectedApp) => {
    protectedApp.addHook("preHandler", authenticate);
    await protectedApp.register(followupRoutes, { prefix: "/api/followups" });
    await protectedApp.register(contactRoutes, { prefix: "/api/contacts" });
    await protectedApp.register(integrationRoutes, { prefix: "/api/integrations" });
    await protectedApp.register(suppressionRoutes, { prefix: "/api/suppressions" });
    await protectedApp.register(webhookEndpointRoutes, { prefix: "/api/webhook-endpoints" });
    await protectedApp.register(miscRoutes, { prefix: "/api" });
  });
  // Uploads authenticate in onRequest, before a (up to 5 MB) body is read.
  await app.register(async (uploadApp) => {
    uploadApp.addHook("onRequest", authenticate);
    await uploadApp.register(attachmentRoutes, { prefix: "/api/attachments" });
  });
  // Public health checks (outside the protected scope).
  const { healthHandler, livenessHandler, readinessHandler } = await import("./routes/misc");
  app.get("/api/health", healthHandler);
  app.get("/healthz", livenessHandler);
  app.get("/api/healthz", livenessHandler);
  app.get("/readyz", readinessHandler);
  app.get("/api/docs.json", async () => openApiDocument(env.appUrl));
  app.get("/api/readyz", readinessHandler);

  return app;
}
