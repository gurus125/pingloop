import { randomUUID } from "node:crypto";
import { sql } from "@server/db";
import { hashPassword } from "@server/auth/password";

/** Create a user directly in the database (fast path for engine tests). */
export async function createTestUser(email = `test-${randomUUID().slice(0, 8)}@example.com`, password = "Password123!") {
  const [u] = await sql<{ id: string }[]>`insert into users (email, password_hash) values (${email}, ${await hashPassword(password)}) returning id`;
  await sql`insert into profiles (id, full_name) values (${u.id}, 'Test User')`;
  return { id: u.id, email, password };
}

export async function deleteTestUser(id: string) {
  await sql`delete from users where id = ${id}`;
}

/** Pretend time has passed: make the follow-up due now. */
export async function makeDue(followupId: string) {
  await sql`update followups set next_run_at = now() - interval '1 second' where id = ${followupId}`;
}
