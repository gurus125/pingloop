// Attachments (WA-05): one image or PDF per loop, sent with the first message on each channel.
import { createHash } from "node:crypto";
import { sql } from "../db";
import { HttpError } from "./followups";

export const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024; // WhatsApp's image limit; plenty for PDFs/quotes
export type AttachmentMime = "image/jpeg" | "image/png" | "application/pdf";

export interface AttachmentMeta {
  id: string;
  filename: string;
  mime_type: AttachmentMime;
  size_bytes: number;
  created_at: Date;
}

export interface AttachmentRow extends AttachmentMeta {
  user_id: string;
  data: Buffer;
  sha256: string;
  wa_media_id: string | null;
  wa_media_phone_id: string | null;
  wa_media_uploaded_at: Date | null;
}

const EXT: Record<AttachmentMime, string> = { "image/jpeg": "jpg", "image/png": "png", "application/pdf": "pdf" };

function quotaBytes() {
  return Math.max(1, Number(process.env.ATTACHMENT_QUOTA_MB ?? 200)) * 1024 * 1024;
}

/** Identify the file from its bytes; the declared content type is never trusted. */
export function sniffMime(buf: Buffer): AttachmentMime | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (buf.length >= 5 && buf.subarray(0, 5).toString("latin1") === "%PDF-") return "application/pdf";
  return null;
}

/** Keep a readable name without paths, control characters or a misleading extension. */
export function safeFilename(raw: string | undefined, mime: AttachmentMime): string {
  const base = (raw ?? "")
    .split(/[\\/]/)
    .pop()!
    .replace(/[\u0000-\u001f\u007f"<>:|?*]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const stem = base.replace(/\.[A-Za-z0-9]{1,5}$/, "").slice(0, 100) || (mime === "application/pdf" ? "document" : "image");
  return `${stem}.${EXT[mime]}`;
}

export async function createAttachment(userId: string, rawName: string | undefined, data: Buffer): Promise<AttachmentMeta> {
  if (!data.length) throw new HttpError(422, "The file is empty");
  if (data.length > MAX_ATTACHMENT_BYTES) throw new HttpError(413, "Files can be up to 5 MB");
  const mime = sniffMime(data);
  if (!mime) throw new HttpError(415, "Attach a JPEG or PNG image, or a PDF");
  const [{ used }] = await sql<{ used: string }[]>`select coalesce(sum(size_bytes), 0)::bigint as used from attachments where user_id = ${userId}`;
  if (Number(used) + data.length > quotaBytes()) throw new HttpError(413, "Your attachment storage is full. Delete old loops to free space.");
  const [row] = await sql<AttachmentMeta[]>`
    insert into attachments (user_id, filename, mime_type, size_bytes, sha256, data)
    values (${userId}, ${safeFilename(rawName, mime)}, ${mime}, ${data.length}, ${createHash("sha256").update(data).digest("hex")}, ${data})
    returning id, filename, mime_type, size_bytes, created_at`;
  return row;
}

export async function getAttachment(userId: string, id: string): Promise<AttachmentRow | null> {
  const [row] = await sql<AttachmentRow[]>`select * from attachments where id = ${id} and user_id = ${userId}`;
  return row ?? null;
}

export async function getAttachmentMeta(userId: string, ids: string[]): Promise<AttachmentMeta[]> {
  if (!ids.length) return [];
  return sql<AttachmentMeta[]>`
    select id, filename, mime_type, size_bytes, created_at from attachments where user_id = ${userId} and id in ${sql(ids)}`;
}

/** Delete an attachment that no loop or message uses (e.g. removed in the composer before sending). */
export async function deleteUnusedAttachment(userId: string, id: string) {
  const r = await sql`
    delete from attachments a where a.id = ${id} and a.user_id = ${userId}
       and not exists (select 1 from followups f where f.attachment_id = a.id)
       and not exists (select 1 from messages m where m.attachment_id = a.id)
    returning id`;
  if (!r.length) throw new HttpError(409, "This attachment is in use or doesn't exist");
}

export function attachmentKind(mime: AttachmentMime): "image" | "document" {
  return mime === "application/pdf" ? "document" : "image";
}
