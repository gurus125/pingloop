import { randomUUID } from "node:crypto";
import { sql } from "@/lib/db";

const SERVICE_ROLE =
  process.env.SUPABASE_SERVICE_ROLE_KEY ??
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU";

/** Create a confirmed user through the Supabase Auth admin API (local stack). */
export async function createTestUser(email = `test-${randomUUID().slice(0, 8)}@example.com`, password = "Password123!") {
  const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1/admin/users`, {
    method: "POST",
    headers: { apikey: SERVICE_ROLE, Authorization: `Bearer ${SERVICE_ROLE}`, "Content-Type": "application/json" },
    body: JSON.stringify({ email, password, email_confirm: true, user_metadata: { full_name: "Test User" } }),
  });
  const json = (await res.json()) as { id: string; email: string };
  if (!res.ok) throw new Error(`createTestUser failed: ${JSON.stringify(json)}`);
  return { id: json.id, email, password };
}

export async function deleteTestUser(id: string) {
  await sql`delete from auth.users where id = ${id}`;
}

/** Pretend time has passed: make the follow-up due now. */
export async function makeDue(followupId: string) {
  await sql`update followups set next_run_at = now() - interval '1 second' where id = ${followupId}`;
}
