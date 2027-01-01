import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { userId } from "../app";
import { contactSchema } from "../validation";
import { createContact, deleteContact, getContact, listContacts, updateContact } from "../data/misc";
import { parseCsv, mapHeader } from "../csv";
import { sql } from "../db";
import { rateKey } from "../app";
import { HttpError, parseId } from "../data/followups";


const MAX_IMPORT_ROWS = 2000;

export default async function contactRoutes(app: FastifyInstance) {
  /** Import contacts from CSV text (name, phone, email, notes; headers are matched flexibly). */
  app.post("/import", { bodyLimit: 2 * 1024 * 1024, config: { rateLimit: { max: 5, timeWindow: "1 minute", keyGenerator: rateKey } } }, async (req) => {
    const uid = userId(req);
    const { csv } = z.object({ csv: z.string().min(1).max(2 * 1024 * 1024) }).parse(req.body);
    const rows = parseCsv(csv);
    if (rows.length < 2) throw new HttpError(422, "The file needs a header row and at least one contact");
    const cols = mapHeader(rows[0]);
    if (cols.name === undefined || (cols.phone === undefined && cols.email === undefined)) {
      throw new HttpError(422, "Couldn't find the columns. Include a header row with Name and Phone and/or Email.");
    }
    if (rows.length - 1 > MAX_IMPORT_ROWS) throw new HttpError(422, `Import up to ${MAX_IMPORT_ROWS} contacts at a time`);
    let created = 0;
    let updated = 0;
    let skipped = 0;
    const errors: { row: number; error: string }[] = [];
    for (let i = 1; i < rows.length; i++) {
      const r = rows[i];
      const get = (k: "name" | "phone" | "email" | "notes") => (cols[k] !== undefined ? (r[cols[k]!] ?? "").trim() : "");
      const parsed = contactSchema.safeParse({ name: get("name"), phone: get("phone") || null, email: get("email") || null, notes: get("notes") || null });
      if (!parsed.success) {
        errors.push({ row: i + 1, error: parsed.error.issues[0]?.message ?? "Invalid row" });
        continue;
      }
      const v = parsed.data;
      const [existing] = await sql<{ id: string; phone: string | null; email: string | null }[]>`
        select id, phone, email from contacts where user_id = ${uid}
           and ((${v.phone}::text is not null and phone = ${v.phone}) or (${v.email}::text is not null and lower(email) = ${v.email}))
         limit 1`;
      if (existing) {
        // Fill in missing details only; never overwrite an existing address.
        if ((!existing.phone && v.phone) || (!existing.email && v.email)) {
          try {
            await sql`update contacts set phone = coalesce(phone, ${v.phone}), email = coalesce(email, ${v.email}) where id = ${existing.id}`;
            updated++;
          } catch {
            errors.push({ row: i + 1, error: "Phone or email already belongs to another contact" });
          }
        } else skipped++;
        continue;
      }
      try {
        await createContact(uid, v);
        created++;
      } catch (e) {
        errors.push({ row: i + 1, error: (e as Error).message });
      }
    }
    return { created, updated, skipped, errors: errors.slice(0, 100), errorCount: errors.length };
  });

  app.get("/", async (req) => {
    const { q } = z.object({ q: z.string().max(200).optional() }).parse(req.query);
    return { items: await listContacts(userId(req), q) };
  });
  app.post("/", async (req, reply) => reply.status(201).send({ contact: await createContact(userId(req), contactSchema.parse(req.body)) }));
  app.get("/:id", async (req) => {
    const c = await getContact(userId(req), parseId(req.params));
    if (!c) throw new HttpError(404, "Contact not found");
    return { contact: c };
  });
  app.put("/:id", async (req) => ({ contact: await updateContact(userId(req), parseId(req.params), contactSchema.parse(req.body)) }));
  app.delete("/:id", async (req) => {
    await deleteContact(userId(req), parseId(req.params));
    return { ok: true };
  });
}
