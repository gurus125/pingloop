import { env } from "./env";

/**
 * Validate configuration at boot. In production, unsafe settings are fatal so a
 * misconfigured deploy fails loudly instead of running insecurely.
 */
export function checkConfig(role: "api" | "worker"): { errors: string[]; warnings: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];
  const prod = env.isProd;
  const push = (cond: boolean, msg: string) => (cond ? (prod ? errors : warnings).push(msg) : undefined);

  try {
    void env.databaseUrl;
  } catch {
    errors.push("DATABASE_URL is required");
  }
  const key = env.encryptionKey;
  if (!key) push(true, "ENCRYPTION_KEY is required to store channel credentials");
  else if (Buffer.from(key, "base64").length !== 32) errors.push("ENCRYPTION_KEY must be 32 bytes, base64 encoded");

  if (role === "api") {
    const local = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/.test(env.appUrl);
    if (local && prod) warnings.push(`APP_URL is ${env.appUrl} (loopback) — fine for local/CI production runs only`);
    else push(!env.appUrl.startsWith("https://"), `APP_URL should be https in production (got ${env.appUrl})`);
    push(!env.systemSmtpUrl, "SMTP_URL is not set: password-reset emails cannot be delivered");
    push(!env.waVerifyToken || env.waVerifyToken.length < 16, "WHATSAPP_WEBHOOK_VERIFY_TOKEN should be a random string of 16+ characters");
    push(!env.emailInboundSecret || env.emailInboundSecret.length < 16, "EMAIL_INBOUND_SECRET should be a random string of 16+ characters");
    if (prod && env.allowMock) warnings.push("ALLOW_MOCK_MODE=true in production: unconnected channels record simulated messages");
  }
  const cron = env.cronSecret;
  if (cron && cron.length < 24) push(true, "CRON_SECRET should be at least 24 characters");
  if (!env.redisUrl) warnings.push("REDIS_URL is not set: scheduling falls back to Postgres polling only");
  return { errors, warnings };
}

export function assertConfig(role: "api" | "worker", log: { warn: (m: string) => void; error: (m: string) => void }) {
  const { errors, warnings } = checkConfig(role);
  warnings.forEach((w) => log.warn(`[config] ${w}`));
  if (errors.length) {
    errors.forEach((e) => log.error(`[config] ${e}`));
    throw new Error(`Refusing to start ${role}: ${errors.length} configuration error(s). See logs.`);
  }
}
