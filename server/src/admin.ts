/**
 * Operator CLI.   npm run admin -- <command> [args]
 *
 *   create-user <email> <password> [--verified]   create an account
 *   reset-password <email> <new-password>          set a password and sign out all sessions
 *   verify-email <email>                           mark an email as verified
 *   loop <followup-id>                             print a loop with its messages
 *   retry-message <message-id>                     re-queue a failed message
 *   reencrypt-secrets                              re-encrypt channel secrets with the current ENCRYPTION_KEY
 *   retention                                      run the data-retention job now
 *   stats                                          counts of users, loops and messages
 */
import { config } from "dotenv";
config({ path: [".env.local", ".env"], quiet: true });

import { sql, closeSql } from "./db";
import { hashPassword, passwordProblem } from "./auth/password";
import { decryptJson, encryptJson, needsReencrypt } from "./crypto";
import { runRetention } from "./retention";
import { enqueueDeliver, closeQueue } from "./engine/queue";

const [, , cmd, ...args] = process.argv;

async function main(): Promise<number> {
  switch (cmd) {
    case "create-user": {
      const [email, password] = args;
      if (!email || !password) return usage();
      const problem = passwordProblem(password, email);
      if (problem) return fail(problem);
      const [u] = await sql<{ id: string }[]>`
        insert into users (email, password_hash, email_verified_at)
        values (${email.toLowerCase()}, ${await hashPassword(password)}, ${args.includes("--verified") ? new Date() : null})
        returning id`;
      await sql`insert into profiles (id, full_name) values (${u.id}, ${email.split("@")[0]})`;
      console.log(`Created user ${email} (${u.id})`);
      return 0;
    }
    case "reset-password": {
      const [email, password] = args;
      if (!email || !password) return usage();
      const problem = passwordProblem(password, email);
      if (problem) return fail(problem);
      const r = await sql<{ id: string }[]>`update users set password_hash = ${await hashPassword(password)}, password_changed_at = now(), failed_logins = 0, locked_until = null where email = ${email.toLowerCase()} returning id`;
      if (!r.length) return fail(`No user ${email}`);
      await sql`delete from sessions where user_id = ${r[0].id}`;
      console.log(`Password reset for ${email}; all sessions signed out.`);
      return 0;
    }
    case "verify-email": {
      const r = await sql`update users set email_verified_at = coalesce(email_verified_at, now()) where email = ${(args[0] ?? "").toLowerCase()} returning id`;
      if (!r.length) return fail(`No user ${args[0]}`);
      console.log(`Verified ${args[0]}`);
      return 0;
    }
    case "loop": {
      const [f] = await sql`select f.*, c.name as contact_name, c.phone, c.email, u.email as owner from followups f join contacts c on c.id = f.contact_id join users u on u.id = f.user_id where f.id = ${args[0]}`;
      if (!f) return fail("Loop not found");
      console.log(JSON.stringify(f, null, 2));
      const msgs = await sql`select id, direction, channel, attempt_no, status, provider, provider_message_id, error_message, retry_count, created_at from messages where followup_id = ${args[0]} order by created_at`;
      console.table(msgs);
      return 0;
    }
    case "retry-message": {
      const r = await sql<{ id: string }[]>`
        update messages set status = 'queued', retry_count = 0, next_retry_at = null, error_code = null, error_message = null, failed_at = null
         where id = ${args[0]} and status = 'failed' and direction = 'outbound' returning id`;
      if (!r.length) return fail("Message not found or not failed");
      await enqueueDeliver(r[0].id, 0);
      console.log("Re-queued. The worker (or the next sweep) will deliver it.");
      return 0;
    }
    case "reencrypt-secrets": {
      const rows = await sql<{ integration_id: string; ciphertext: string }[]>`select integration_id, ciphertext from integration_secrets`;
      let done = 0;
      for (const r of rows) {
        if (!needsReencrypt(r.ciphertext)) continue;
        const plain = decryptJson(r.ciphertext);
        await sql`update integration_secrets set ciphertext = ${encryptJson(plain)}, updated_at = now() where integration_id = ${r.integration_id}`;
        done++;
      }
      console.log(`Re-encrypted ${done} of ${rows.length} secrets with the current key.`);
      return 0;
    }
    case "retention":
      console.log(await runRetention());
      return 0;
    case "stats": {
      const [s] = await sql`select (select count(*) from users)::int as users,
        (select count(*) from followups where status in ('active','paused'))::int as open_loops,
        (select count(*) from followups)::int as loops,
        (select count(*) from messages)::int as messages,
        (select count(*) from messages where status = 'failed')::int as failed_messages`;
      console.table([s]);
      return 0;
    }
    default:
      return usage();
  }
}

function usage() {
  console.log(
    "Usage: npm run admin -- <create-user|reset-password|verify-email|loop|retry-message|reencrypt-secrets|retention|stats> [args]\nSee server/src/admin.ts for details.",
  );
  return 1;
}
function fail(msg: string) {
  console.error(`Error: ${msg}`);
  return 1;
}

main()
  .then(async (code) => {
    await closeQueue();
    await closeSql();
    process.exit(code);
  })
  .catch(async (e) => {
    console.error(e);
    await closeSql();
    process.exit(1);
  });
