// OAuth 2.0 / OpenID Connect for "Sign in with Google" (AUTH-04) and for connecting Gmail /
// Outlook as the email sender (EM-06). Authorization-code flow with PKCE; state, nonce and the
// code verifier live in a short-lived signed httpOnly cookie (no server-side session needed).
import { createHash, createHmac, createPublicKey, randomBytes, verify as cryptoVerify } from "node:crypto";
import { env } from "../env";
import { safeEqual } from "../crypto";
import { HttpError } from "../data/followups";

export type OAuthProvider = "google" | "microsoft";
export type OAuthPurpose = "login" | "email";

interface ProviderEndpoints {
  authorize: string;
  token: string;
  jwks?: string;
  issuer?: string;
}

export interface OAuthIdentity {
  subject: string;
  email: string;
  emailVerified: boolean;
  name: string | null;
}

export interface OAuthTokens {
  accessToken: string;
  refreshToken: string | null;
  expiresIn: number;
  identity: OAuthIdentity;
}

const ALL: OAuthProvider[] = ["google", "microsoft"];

function creds(p: OAuthProvider) {
  const id = process.env[p === "google" ? "GOOGLE_CLIENT_ID" : "MICROSOFT_CLIENT_ID"];
  const secret = process.env[p === "google" ? "GOOGLE_CLIENT_SECRET" : "MICROSOFT_CLIENT_SECRET"];
  return id && secret ? { id, secret } : null;
}

export function oauthConfigured(p: OAuthProvider): boolean {
  return !!creds(p);
}

export function configuredProviders() {
  return Object.fromEntries(ALL.map((p) => [p, oauthConfigured(p)])) as Record<OAuthProvider, boolean>;
}

/** Google sign-in is offered only for Google; Microsoft is used for Outlook sending. */
export function loginProviders() {
  return { google: oauthConfigured("google") };
}

export function redirectUri(p: OAuthProvider) {
  return `${env.appUrl}/api/oauth/${p}/callback`;
}

const discoveryCache = new Map<string, { at: number; doc: Record<string, string> }>();

async function endpoints(p: OAuthProvider): Promise<ProviderEndpoints> {
  if (p === "google") {
    const issuer = (process.env.GOOGLE_ISSUER ?? "https://accounts.google.com").replace(/\/$/, "");
    const cached = discoveryCache.get(issuer);
    let doc = cached && Date.now() - cached.at < 3600_000 ? cached.doc : null;
    if (!doc) {
      const res = await fetch(`${issuer}/.well-known/openid-configuration`, { signal: AbortSignal.timeout(10_000) });
      if (!res.ok) throw new HttpError(502, "Couldn't reach Google sign-in. Try again.");
      doc = (await res.json()) as Record<string, string>;
      discoveryCache.set(issuer, { at: Date.now(), doc });
    }
    return { authorize: doc.authorization_endpoint, token: doc.token_endpoint, jwks: doc.jwks_uri, issuer: doc.issuer };
  }
  const authority = (process.env.MICROSOFT_AUTHORITY ?? "https://login.microsoftonline.com").replace(/\/$/, "");
  const tenant = process.env.MICROSOFT_TENANT ?? "common";
  return { authorize: `${authority}/${tenant}/oauth2/v2.0/authorize`, token: `${authority}/${tenant}/oauth2/v2.0/token` };
}

function scopes(p: OAuthProvider, purpose: OAuthPurpose) {
  if (p === "google") return purpose === "login" ? "openid email profile" : "openid email https://mail.google.com/";
  return "openid email profile offline_access https://outlook.office.com/SMTP.Send https://outlook.office.com/IMAP.AccessAsUser.All";
}

// ---- Signed state cookie ----------------------------------------------------------

export interface OAuthState {
  state: string;
  verifier: string;
  nonce: string;
  purpose: OAuthPurpose;
  next: string;
  uid?: string; // set for purpose=email (the signed-in user connecting a mailbox)
  exp: number;
}

function stateKey() {
  return createHmac("sha256", env.encryptionKey ?? "dev-oauth-key").update("pingloop-oauth-state").digest();
}

export function sealState(s: OAuthState): string {
  const payload = Buffer.from(JSON.stringify(s)).toString("base64url");
  return `${payload}.${createHmac("sha256", stateKey()).update(payload).digest("base64url")}`;
}

export function openState(cookie: string | undefined): OAuthState | null {
  if (!cookie) return null;
  const [payload, sig] = cookie.split(".");
  if (!payload || !sig || !safeEqual(sig, createHmac("sha256", stateKey()).update(payload).digest("base64url"))) return null;
  try {
    const s = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as OAuthState;
    return s.exp > Date.now() ? s : null;
  } catch {
    return null;
  }
}

export function safeNext(next: string | undefined, fallback: string) {
  return next && next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/\\") ? next : fallback;
}

/** Build the provider redirect URL plus the state cookie value. */
export async function beginAuthorization(p: OAuthProvider, purpose: OAuthPurpose, next: string, uid?: string) {
  const c = creds(p);
  if (!c) throw new HttpError(404, "This sign-in option isn't configured");
  const ep = await endpoints(p);
  const st: OAuthState = {
    state: randomBytes(16).toString("base64url"),
    verifier: randomBytes(32).toString("base64url"),
    nonce: randomBytes(16).toString("base64url"),
    purpose,
    next,
    uid,
    exp: Date.now() + 10 * 60_000,
  };
  const params = new URLSearchParams({
    client_id: c.id,
    redirect_uri: redirectUri(p),
    response_type: "code",
    scope: scopes(p, purpose),
    state: st.state,
    nonce: st.nonce,
    code_challenge: createHash("sha256").update(st.verifier).digest("base64url"),
    code_challenge_method: "S256",
  });
  if (purpose === "email") {
    params.set("prompt", p === "google" ? "consent" : "select_account");
    if (p === "google") params.set("access_type", "offline");
  } else params.set("prompt", "select_account");
  return { url: `${ep.authorize}?${params}`, cookie: sealState(st) };
}

// ---- ID token verification ------------------------------------------------------------

function decodeJwt(token: string) {
  const [h, p, s] = token.split(".");
  if (!h || !p || !s) throw new HttpError(401, "Malformed identity token");
  return {
    header: JSON.parse(Buffer.from(h, "base64url").toString()) as { alg: string; kid?: string },
    claims: JSON.parse(Buffer.from(p, "base64url").toString()) as Record<string, unknown>,
    signingInput: `${h}.${p}`,
    signature: Buffer.from(s, "base64url"),
  };
}

const jwksCache = new Map<string, { at: number; keys: Array<Record<string, string>> }>();

async function verifySignature(jwt: ReturnType<typeof decodeJwt>, jwksUri: string) {
  if (jwt.header.alg !== "RS256") throw new HttpError(401, "Unsupported identity token algorithm");
  let cached = jwksCache.get(jwksUri);
  const findKey = () => cached?.keys.find((k) => k.kid === jwt.header.kid);
  if (!cached || Date.now() - cached.at > 3600_000 || !findKey()) {
    const res = await fetch(jwksUri, { signal: AbortSignal.timeout(10_000) });
    cached = { at: Date.now(), keys: ((await res.json()) as { keys: Array<Record<string, string>> }).keys ?? [] };
    jwksCache.set(jwksUri, cached);
  }
  const jwk = findKey();
  if (!jwk) throw new HttpError(401, "Unknown identity token key");
  const key = createPublicKey({ key: jwk as never, format: "jwk" });
  if (!cryptoVerify("RSA-SHA256", Buffer.from(jwt.signingInput), key, jwt.signature)) throw new HttpError(401, "Invalid identity token signature");
}

/** Exchange the authorization code (with the PKCE verifier) and validate the ID token. */
export async function completeAuthorization(p: OAuthProvider, code: string, st: OAuthState): Promise<OAuthTokens> {
  const c = creds(p);
  if (!c) throw new HttpError(404, "This sign-in option isn't configured");
  const ep = await endpoints(p);
  const res = await fetch(ep.token, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: redirectUri(p), client_id: c.id, client_secret: c.secret, code_verifier: st.verifier }),
    signal: AbortSignal.timeout(15_000),
  });
  const json = (await res.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; expires_in?: number; id_token?: string; error?: string; error_description?: string };
  if (!res.ok || !json.id_token || !json.access_token) throw new HttpError(401, `Sign-in failed: ${json.error_description ?? json.error ?? res.status}`);
  const jwt = decodeJwt(json.id_token);
  // Google tokens are signature-checked against its JWKS. For Microsoft (multi-tenant issuer),
  // the token came straight from the token endpoint over TLS with our client secret, which OIDC
  // Core §3.1.3.7 accepts in place of signature validation.
  if (p === "google" && ep.jwks) await verifySignature(jwt, ep.jwks);
  const cl = jwt.claims;
  const aud = Array.isArray(cl.aud) ? cl.aud : [cl.aud];
  if (!aud.includes(c.id)) throw new HttpError(401, "Identity token audience mismatch");
  if (typeof cl.exp !== "number" || cl.exp * 1000 < Date.now() - 60_000) throw new HttpError(401, "Identity token expired");
  if (p === "google" && ep.issuer && cl.iss !== ep.issuer && cl.iss !== ep.issuer.replace(/^https:\/\//, "")) throw new HttpError(401, "Identity token issuer mismatch");
  if (cl.nonce !== st.nonce) throw new HttpError(401, "Identity token nonce mismatch");
  const email = String(cl.email ?? cl.preferred_username ?? "").toLowerCase();
  if (!email || !cl.sub) throw new HttpError(401, "The account didn't share an email address");
  return {
    accessToken: json.access_token,
    refreshToken: json.refresh_token ?? null,
    expiresIn: json.expires_in ?? 3600,
    identity: {
      subject: String(cl.sub),
      email,
      // Microsoft work/school accounts don't send email_verified; the mailbox itself is proven by the SMTP/IMAP scopes.
      emailVerified: p === "microsoft" ? true : cl.email_verified === true || cl.email_verified === "true",
      name: (cl.name as string) ?? null,
    },
  };
}

// ---- Refresh tokens → access tokens (for SMTP/IMAP XOAUTH2) ----------------------------------

const accessCache = new Map<string, { token: string; exp: number }>();

export async function accessTokenFromRefresh(p: OAuthProvider, refreshToken: string): Promise<string> {
  const key = `${p}:${createHash("sha256").update(refreshToken).digest("hex")}`;
  const hit = accessCache.get(key);
  if (hit && hit.exp > Date.now() + 60_000) return hit.token;
  const c = creds(p);
  if (!c) throw new Error(`${p === "google" ? "Google" : "Microsoft"} OAuth isn't configured on the server`);
  const ep = await endpoints(p);
  const res = await fetch(ep.token, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: refreshToken, client_id: c.id, client_secret: c.secret }),
    signal: AbortSignal.timeout(15_000),
  });
  const json = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error?: string; error_description?: string };
  if (!res.ok || !json.access_token) {
    throw new Error(`The ${p === "google" ? "Google" : "Microsoft"} connection expired or was revoked — reconnect the mailbox (${json.error ?? res.status}).`);
  }
  accessCache.set(key, { token: json.access_token, exp: Date.now() + (json.expires_in ?? 3600) * 1000 });
  return json.access_token;
}

export const OAUTH_MAIL_PRESETS: Record<OAuthProvider, { smtpHost: string; smtpPort: number; smtpSecure: boolean; imapHost: string; imapPort: number }> = {
  google: { smtpHost: "smtp.gmail.com", smtpPort: 465, smtpSecure: true, imapHost: "imap.gmail.com", imapPort: 993 },
  microsoft: { smtpHost: "smtp.office365.com", smtpPort: 587, smtpSecure: false, imapHost: "outlook.office365.com", imapPort: 993 },
};
