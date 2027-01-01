import { sessionCookieName } from "../../shared/cookie";

// Centralised environment access. Works in Next.js (server) and the standalone worker.

function read(name: string): string | undefined {
  const v = process.env[name];
  return v === undefined || v === "" ? undefined : v;
}

function required(name: string): string {
  const v = read(name);
  if (!v) throw new Error(`Missing required environment variable ${name}. See .env.example.`);
  return v;
}

export const env = {
  get nodeEnv() {
    return read("NODE_ENV") ?? "development";
  },
  get isProd() {
    return this.nodeEnv === "production";
  },
  get apiPort() {
    return Number(read("API_PORT") ?? read("PORT") ?? 4000);
  },
  /** Extra origins allowed to call the API with credentials (comma-separated). APP_URL is always allowed. */
  get corsOrigins() {
    return (read("CORS_ORIGINS") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  },
  /** Max auth attempts (login/register/reset) per IP per minute. */
  get authRateLimit() {
    return Math.max(1, Number(read("AUTH_RATE_LIMIT_PER_MIN") ?? 10));
  },
  get sessionCookie() {
    return sessionCookieName(process.env);
  },
  get sessionDays() {
    return Number(read("SESSION_DAYS") ?? 30);
  },
  /** Cookie "Secure" flag. Defaults to true when APP_URL is https. */
  get cookieSecure() {
    const v = read("COOKIE_SECURE");
    return v ? v === "true" : (read("APP_URL") ?? "").startsWith("https://");
  },
  /** SMTP for system mail (password reset, verification): smtp://user:pass@host:port or smtps://… */
  get systemSmtpUrl() {
    return read("SMTP_URL");
  },
  get mailFrom() {
    return read("MAIL_FROM") ?? "PingLoop <no-reply@pingloop.local>";
  },
  get appUrl() {
    return (read("APP_URL") ?? "http://localhost:3000").replace(/\/$/, "");
  },
  get databaseUrl() {
    return required("DATABASE_URL");
  },
  get redisUrl() {
    return read("REDIS_URL");
  },
  get sweepSeconds() {
    return Math.max(2, Number(read("SCHEDULER_SWEEP_SECONDS") ?? 15));
  },
  get cronSecret() {
    return read("CRON_SECRET");
  },
  get encryptionKey() {
    return read("ENCRYPTION_KEY");
  },
  get waVerifyToken() {
    return read("WHATSAPP_WEBHOOK_VERIFY_TOKEN");
  },
  get waAppSecret() {
    return read("WHATSAPP_APP_SECRET");
  },
  get waApiVersion() {
    return read("WHATSAPP_API_VERSION") ?? "v23.0";
  },
  get waGraphBase() {
    return (read("WHATSAPP_GRAPH_BASE_URL") ?? "https://graph.facebook.com").replace(/\/$/, "");
  },
  get emailInboundSecret() {
    return read("EMAIL_INBOUND_SECRET");
  },
  get resendWebhookSecret() {
    return read("RESEND_WEBHOOK_SECRET");
  },
  get allowMock() {
    return (read("ALLOW_MOCK_MODE") ?? "true").toLowerCase() !== "false";
  },
};
