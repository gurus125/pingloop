# Security

## Reporting
Please report vulnerabilities privately to the maintainers rather than opening a public issue.

## Controls in place
- **Authentication**: scrypt password hashes (N=2^15); 256-bit opaque session tokens stored as SHA-256 hashes; sliding 30-day sessions; lockout after 10 failed logins; per-IP rate limits on auth endpoints; single-use, hashed, expiring tokens for password reset (60 min) and email verification (48 h); all other sessions revoked when a password is reset or changed.
- **Sessions and CSRF**: httpOnly, SameSite=Lax cookies (Secure over https). Cookie-authenticated writes must come from an allowed `Origin`; cross-site `Sec-Fetch-Site` is rejected. Bearer tokens are available for native clients.
- **Authorization**: every query is scoped to the signed-in user; cross-user access returns 404 (tested).
- **Secrets at rest**: channel credentials are encrypted with AES-256-GCM (`ENCRYPTION_KEY`) and never returned by the API.
- **Webhooks**: Meta `X-Hub-Signature-256` and Resend/Svix signatures are verified, and unsigned WhatsApp payloads are refused in production. A shared secret protects the inbound email webhook. Replays are de-duplicated by body hash.
- **SSRF**: user-supplied SMTP hosts are resolved, private/reserved ranges and non-SMTP ports are refused in production, and the vetted IP is pinned.
- **Headers**:
  - Web: nonce-based CSP, HSTS, X-Frame-Options DENY, nosniff, Referrer-Policy, Permissions-Policy, COOP.
  - API: the same protections plus `Cache-Control: no-store` and request IDs.
- **Logging**: structured JSON logs with authorization headers, cookies, tokens, passwords and SMTP credentials redacted.
- **Configuration**: the API and worker refuse to start in production with unsafe settings (missing or invalid `ENCRYPTION_KEY`, non-https `APP_URL`, short secrets).
- **Limits**: 256 KB default request body (5 MB for inbound email); database statement and idle-transaction timeouts.

## Dependency audit
`npm audit --omit=dev` reports **0 vulnerabilities** in runtime dependencies. The remaining advisories (css-what, domutils) come only through `@capacitor/assets`, a development-time icon generator that processes the project's own image files and isn't part of any deployed artifact.
