import { config } from "dotenv";
config({ path: [".env.test", ".env.local"], quiet: true });
// Integration tests drive the engine directly; don't push jobs into a real Redis.
process.env.REDIS_URL = "";
// Exercise the production auth rate limit regardless of local dev overrides.
process.env.AUTH_RATE_LIMIT_PER_MIN = "10";
