import { sql } from "../db";
import { env } from "../env";
import { randomToken, sha256 } from "./tokens";

export interface AuthUser {
  id: string;
  email: string;
  email_verified_at: Date | null;
  created_at: Date;
}

export interface SessionInfo {
  user: AuthUser;
  sessionId: string;
  expiresAt: Date;
}

export async function createSession(userId: string, meta: { userAgent?: string | null; ip?: string | null } = {}) {
  const token = randomToken(32);
  const expiresAt = new Date(Date.now() + env.sessionDays * 86400_000);
  const [row] = await sql<{ id: string }[]>`
    insert into sessions (user_id, token_hash, user_agent, ip, expires_at)
    values (${userId}, ${sha256(token)}, ${meta.userAgent?.slice(0, 300) ?? null}, ${meta.ip ?? null}, ${expiresAt})
    returning id`;
  return { token, sessionId: row.id, expiresAt };
}

/**
 * Resolve a session token. Sessions slide: when more than a day has passed since the
 * last renewal, the expiry moves forward again.
 */
export async function getSession(token: string | undefined | null): Promise<SessionInfo | null> {
  if (!token || token.length < 20 || token.length > 200) return null;
  const [row] = await sql<(AuthUser & { session_id: string; expires_at: Date; last_used_at: Date })[]>`
    select u.id, u.email, u.email_verified_at, u.created_at, s.id as session_id, s.expires_at, s.last_used_at
      from sessions s join users u on u.id = s.user_id
     where s.token_hash = ${sha256(token)} and s.expires_at > now()`;
  if (!row) return null;
  let expiresAt = row.expires_at;
  if (Date.now() - row.last_used_at.getTime() > 86400_000) {
    expiresAt = new Date(Date.now() + env.sessionDays * 86400_000);
    await sql`update sessions set last_used_at = now(), expires_at = ${expiresAt} where id = ${row.session_id}`;
  }
  return {
    user: { id: row.id, email: row.email, email_verified_at: row.email_verified_at, created_at: row.created_at },
    sessionId: row.session_id,
    expiresAt,
  };
}

export async function deleteSession(token: string) {
  await sql`delete from sessions where token_hash = ${sha256(token)}`;
}

export async function deleteUserSessions(userId: string, exceptSessionId?: string) {
  if (exceptSessionId) await sql`delete from sessions where user_id = ${userId} and id <> ${exceptSessionId}`;
  else await sql`delete from sessions where user_id = ${userId}`;
}

export async function purgeExpired() {
  await sql`delete from sessions where expires_at < now()`;
  await sql`delete from auth_tokens where expires_at < now() - interval '7 days'`;
}
