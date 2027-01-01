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
  get appUrl() {
    return (read("APP_URL") ?? "http://localhost:3000").replace(/\/$/, "");
  },
  get supabaseUrl() {
    return required("NEXT_PUBLIC_SUPABASE_URL");
  },
  get supabaseAnonKey() {
    return read("NEXT_PUBLIC_SUPABASE_ANON_KEY") ?? required("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY");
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
