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
 *   seed-demo <email> [password]                   create a demo account with contacts and loops in every state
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
    case "seed-demo": {
      const [email, password = "Demo-Password-123"] = args;
      if (!email) return usage();
      let [u] = await sql<{ id: string }[]>`select id from users where email = ${email.toLowerCase()}`;
      if (!u) {
        [u] = await sql<{ id: string }[]>`insert into users (email, password_hash, email_verified_at) values (${email.toLowerCase()}, ${await hashPassword(password)}, now()) returning id`;
        await sql`insert into profiles (id, full_name, timezone) values (${u.id}, 'Demo User', 'Asia/Kolkata')`;
      }
      const people = [
        ["Rahul Kapoor", "+919876500001", "rahul@demo.test", "active", "Hi {{first_name}}, could you send the signed proposal today?"],
        ["Ananya Iyer", "+919876500002", "ananya@demo.test", "completed", "Hi {{first_name}}, following up on the December invoice."],
        ["Karan Mehta", "+919876500003", null, "expired", "Hi {{first_name}}, are we still on for the demo?"],
        ["Sara Thomas", null, "sara@demo.test", "paused", "Hi {{first_name}}, checking on the contract review."],
        ["Vikram Rao", "+919876500005", "vikram@demo.test", "scheduled", "Hi {{first_name}}, quick reminder about Friday's delivery."],
      ] as const;
      for (const [name, phone, mail, state, text] of people) {
        const [c] = await sql<{ id: string }[]>`
          insert into contacts (user_id, name, phone, email) values (${u.id}, ${name}, ${phone}, ${mail})
          on conflict do nothing returning id`;
        if (!c) continue;
        const channels = [phone ? "whatsapp" : null, mail ? "email" : null].filter(Boolean) as string[];
        const first = name.split(" ")[0];
        const attempts = state === "scheduled" ? 0 : state === "expired" ? 3 : 2;
        const status = state === "scheduled" ? "active" : state;
        const reason = state === "completed" ? "replied" : state === "expired" ? "max_attempts" : null;
        const next = ["active", "scheduled"].includes(state) ? new Date(Date.now() + (state === "scheduled" ? 3 : 20) * 3600_000) : null;
        const [f] = await sql<{ id: string }[]>`
          insert into followups (user_id, contact_id, channels, initial_message, followup_message, interval_minutes, max_attempts, status, status_reason,
                                 attempts_made, start_at, next_run_at, last_attempt_at, replied_at, completed_at, priority)
          values (${u.id}, ${c.id}, ${channels}, ${text}, 'Gentle reminder on this 🙏', 1440, 3, ${status}, ${reason}, ${attempts},
                  now() - interval '3 days', ${next}, ${attempts ? new Date(Date.now() - 4 * 3600_000) : null},
                  ${state === "completed" ? new Date() : null}, ${["completed", "expired"].includes(state) ? new Date() : null},
                  ${name.startsWith("Karan") ? "urgent" : "normal"})
          returning id`;
        for (let n = 1; n <= attempts; n++) {
          for (const ch of channels) {
            await sql`insert into messages (user_id, followup_id, contact_id, direction, channel, kind, attempt_no, body, subject, to_address, status, provider, provider_message_id, is_mock, sent_at, created_at)
                      values (${u.id}, ${f.id}, ${c.id}, 'outbound', ${ch}, ${n === 1 ? "initial" : "followup"}, ${n}, ${n === 1 ? text.replace("{{first_name}}", first) : "Gentle reminder on this 🙏"},
                              ${ch === "email" ? "Following up" : null}, ${ch === "whatsapp" ? phone : mail}, 'simulated', 'mock', ${`mock_seed_${f.id}_${n}_${ch}`}, true,
                              now() - make_interval(days => ${3 - n}), now() - make_interval(days => ${3 - n}))`;
          }
        }
        if (state === "completed") {
          await sql`insert into messages (user_id, followup_id, contact_id, direction, channel, kind, body, from_address, status, provider, is_mock, sent_at)
                    values (${u.id}, ${f.id}, ${c.id}, 'inbound', ${channels[0]}, 'reply', 'Paid this morning, thanks!', ${phone ?? mail}, 'received', 'mock', true, now())`;
        }
      }
      console.log(`Demo data ready for ${email} (password: ${password}). All demo messages are marked as simulated.`);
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
    "Usage: npm run admin -- <create-user|reset-password|verify-email|loop|retry-message|reencrypt-secrets|retention|stats|seed-demo> [args]\nSee server/src/admin.ts for details.",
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
