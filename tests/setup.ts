import { config } from "dotenv";
config({ path: [".env.test", ".env.local"], quiet: true });
// Use the isolated test database prepared by tests/global-setup.ts.
if (process.env.PINGLOOP_TEST_DATABASE_URL) process.env.DATABASE_URL = process.env.PINGLOOP_TEST_DATABASE_URL;
// Integration tests drive the engine directly; don't push jobs into a real Redis.
process.env.REDIS_URL = "";
process.env.NODE_ENV = "test";
// Exercise the production auth rate limit regardless of local dev overrides.
process.env.AUTH_RATE_LIMIT_PER_MIN = "10";
