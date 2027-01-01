import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { userId } from "../app";
import { contactSchema } from "../validation";
import { createContact, deleteContact, getContact, listContacts, updateContact } from "../data/misc";
import { HttpError } from "../data/followups";

const idParam = z.object({ id: z.uuid("Not found") });

export default async function contactRoutes(app: FastifyInstance) {
  app.get("/", async (req) => {
    const { q } = z.object({ q: z.string().max(200).optional() }).parse(req.query);
    return { items: await listContacts(userId(req), q) };
  });
  app.post("/", async (req, reply) => reply.status(201).send({ contact: await createContact(userId(req), contactSchema.parse(req.body)) }));
  app.get("/:id", async (req) => {
    const c = await getContact(userId(req), idParam.parse(req.params).id);
    if (!c) throw new HttpError(404, "Contact not found");
    return { contact: c };
  });
  app.put("/:id", async (req) => ({ contact: await updateContact(userId(req), idParam.parse(req.params).id, contactSchema.parse(req.body)) }));
  app.delete("/:id", async (req) => {
    await deleteContact(userId(req), idParam.parse(req.params).id);
    return { ok: true };
  });
}
