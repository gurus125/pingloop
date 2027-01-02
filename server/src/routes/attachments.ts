import type { FastifyInstance } from "fastify";
import { userId, rateKey } from "../app";
import { HttpError, parseId } from "../data/followups";
import { createAttachment, deleteUnusedAttachment, getAttachment, MAX_ATTACHMENT_BYTES } from "../data/attachments";

// The body is the raw file. The declared type only selects this parser; the real type is sniffed.
const UPLOAD_TYPES = ["image/jpeg", "image/png", "application/pdf", "application/octet-stream"];

export default async function attachmentRoutes(app: FastifyInstance) {
  app.addContentTypeParser(UPLOAD_TYPES, { parseAs: "buffer", bodyLimit: MAX_ATTACHMENT_BYTES + 1 }, (_req, body, done) => done(null, body));

  /** Upload one image (JPEG/PNG) or PDF, up to 5 MB. File name in the X-Filename header (URI-encoded). */
  app.post(
    "/",
    { bodyLimit: MAX_ATTACHMENT_BYTES + 1, config: { rateLimit: { max: 30, timeWindow: "1 minute", keyGenerator: rateKey } } },
    async (req, reply) => {
      if (!Buffer.isBuffer(req.body)) throw new HttpError(415, "Send the file itself as the request body (image/jpeg, image/png or application/pdf)");
      const raw = req.headers["x-filename"];
      let name: string | undefined;
      try {
        name = typeof raw === "string" ? decodeURIComponent(raw) : undefined;
      } catch {
        name = undefined;
      }
      const attachment = await createAttachment(userId(req), name, req.body);
      return reply.status(201).send({ attachment });
    },
  );

  /** Download (owner only). Images display inline; PDFs always download. Sandboxed, never sniffed. */
  app.get("/:id", async (req, reply) => {
    const att = await getAttachment(userId(req), parseId(req.params));
    if (!att) throw new HttpError(404, "Attachment not found");
    const ascii = att.filename.replace(/[^\x20-\x7e]|["\\]/g, "_");
    return reply
      .header("content-type", att.mime_type)
      .header("content-disposition", `${att.mime_type === "application/pdf" ? "attachment" : "inline"}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(att.filename)}`)
      .header("content-security-policy", "default-src 'none'; img-src 'self'; sandbox")
      .header("cache-control", "private, max-age=3600")
      .send(att.data);
  });

  /** Remove an attachment that isn't used by any loop yet (composer "remove"). */
  app.delete("/:id", async (req) => {
    await deleteUnusedAttachment(userId(req), parseId(req.params));
    return { ok: true };
  });
}
