// Which external sign-in / mailbox options the API has credentials for. Read on the server and
// cached for 5 minutes, so auth pages render the right buttons in the first HTML (no layout shift).
const BACKEND = (process.env.BACKEND_URL ?? "http://127.0.0.1:4000").replace(/\/$/, "");

export interface OAuthProviders {
  login: { google: boolean };
  mail: { google: boolean; microsoft: boolean };
}

const NONE: OAuthProviders = { login: { google: false }, mail: { google: false, microsoft: false } };

export async function getOAuthProviders(): Promise<OAuthProviders> {
  try {
    const res = await fetch(`${BACKEND}/api/oauth/providers`, { next: { revalidate: 300 }, signal: AbortSignal.timeout(1500) });
    if (!res.ok) return NONE;
    return { ...NONE, ...((await res.json()) as Partial<OAuthProviders>) };
  } catch {
    return NONE;
  }
}
