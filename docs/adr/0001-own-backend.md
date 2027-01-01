# ADR 0001 — Self-written backend instead of a BaaS

**Status:** accepted · **Context:** The first iteration used Supabase (Postgres + Auth). The product owner asked for a self-written backend.

**Decision:** A standalone Fastify (TypeScript) API in `server/` owns authentication, business logic, webhooks and scheduling, against any PostgreSQL. The Next.js app is UI-only and proxies `/api/*` to it, so browsers and the Android WebView stay same-origin and share the httpOnly session cookie.

**Consequences:**
- Full control over auth (scrypt, hashed session tokens, lockout, rate limits), data model and portability (any Postgres host).
- We maintain auth ourselves, which means careful tests (see `tests/integration/auth.test.ts`) and security reviews.
- Native/API clients use Bearer tokens from the same endpoints.
