# Sign in with Google, and sending from Gmail / Outlook

Both features are optional. They stay hidden until the server has the credentials below. Tokens are stored encrypted with `ENCRYPTION_KEY`, like every other channel secret, and the API never returns them.

| Feature | Env vars | Redirect URI to register |
|---|---|---|
| Sign in with Google | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | `${APP_URL}/api/oauth/google/callback` |
| Connect Gmail (send + read replies) | same Google client | same |
| Connect Outlook / Microsoft 365 | `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET`, `MICROSOFT_TENANT` | `${APP_URL}/api/oauth/microsoft/callback` |

## How it works
- The flow is authorization code + PKCE (S256). State, nonce and the PKCE verifier live in a signed httpOnly cookie that lasts 10 minutes and is scoped to `/api/oauth`.
- For Google ID tokens, PingLoop checks the RS256 signature against Google's published keys (JWKS), plus the issuer, audience, expiry and nonce.
- **Sign-in:**
  - A new Google account creates a PingLoop account with the email already verified.
  - An existing account with the same verified email is linked to it.
  - Accounts with 2FA still have to enter their TOTP code.
  - Post-login redirects only go to paths on this site (no open redirect).
- **Sending:**
  - PingLoop stores only the refresh token. It gets short-lived access tokens for SMTP (XOAUTH2), and for IMAP, which is how replies are tracked.
  - If the user revokes access, sends fail with a clear "reconnect the mailbox" error. They are not retried in a loop.

## Google
1. Go to Google Cloud Console → APIs & Services → **OAuth consent screen**. Choose External, then add your app name, support email, privacy policy (`/privacy`) and terms (`/terms`) links.
2. Go to **Credentials**, then Create credentials → OAuth client ID → *Web application*. Add the redirect URI above.
3. Scopes: sign-in uses `openid email profile`, and Connect Gmail adds `https://mail.google.com/`.

> ⚠️ `https://mail.google.com/` is a **restricted scope**. While the app is in testing, only listed test users (up to 100) can connect Gmail. Opening it to everyone requires Google's OAuth verification and an annual third-party security assessment (CASA). Sign in with Google alone doesn't need this. Until you're verified, offer SMTP with an app password, which is always available.

## Microsoft (Outlook / Microsoft 365)
1. Go to Entra admin center → App registrations → **New registration**. For supported account types, pick "Accounts in any organizational directory and personal Microsoft accounts" (with `MICROSOFT_TENANT=common`).
2. Add a *Web* redirect URI, using the one above.
3. Under Certificates & secrets, create a client secret and copy its **value** (not its ID).
4. Under API permissions, add these delegated permissions: `openid`, `email`, `profile`, `offline_access`, `SMTP.Send`, `IMAP.AccessAsUser.All` (from *Office 365 Exchange Online*).
5. Work/school accounts only: the tenant must allow **SMTP AUTH** for the mailbox (Exchange admin → mailbox → Manage email apps → Authenticated SMTP). Many tenants disable it by default.

## Testing
`tests/integration/oauth.test.ts` runs the whole flow against a fake OpenID provider. It checks real RS256-signed ID tokens, PKCE, refresh grants and revocation, and uses a local SMTP server that accepts only XOAUTH2. The tests also check that forged signatures, wrong audiences, nonce replays, expired tokens, state mismatches, unverified emails and off-site redirects are all refused.
