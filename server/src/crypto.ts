import { createCipheriv, createDecipheriv, createHash, randomBytes, createHmac, timingSafeEqual } from "node:crypto";
import { env } from "./env";

// AES-256-GCM envelope for integration secrets.
//   v2.<kid>.<iv>.<tag>.<ciphertext>   (kid = first 8 hex chars of SHA-256(key))
//   v1.<iv>.<tag>.<ciphertext>          (legacy, no key id)
// Rotation: set the new key as ENCRYPTION_KEY and the old one(s) in ENCRYPTION_KEY_PREVIOUS
// (comma-separated), then run `npm run admin -- reencrypt-secrets`.

function parseKey(raw: string): Buffer {
  const buf = Buffer.from(raw.trim(), "base64");
  if (buf.length !== 32) throw new Error("Encryption keys must be 32 bytes, base64 encoded.");
  return buf;
}

function keyId(key: Buffer): string {
  return createHash("sha256").update(key).digest("hex").slice(0, 8);
}

function currentKey(): Buffer {
  const raw = env.encryptionKey;
  if (!raw) throw new Error("ENCRYPTION_KEY is not set; cannot store integration secrets.");
  return parseKey(raw);
}

function allKeys(): Buffer[] {
  const prev = (process.env.ENCRYPTION_KEY_PREVIOUS ?? "").split(",").map((k) => k.trim()).filter(Boolean).map(parseKey);
  return [currentKey(), ...prev];
}

export function currentKeyId(): string {
  return keyId(currentKey());
}

export function encryptJson(value: unknown): string {
  const key = currentKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ["v2", keyId(key), iv.toString("base64url"), tag.toString("base64url"), ct.toString("base64url")].join(".");
}

function open(key: Buffer, iv: string, tag: string, ct: string): string {
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(ct, "base64url")), decipher.final()]).toString("utf8");
}

export function decryptJson<T = unknown>(payload: string): T {
  const parts = payload.split(".");
  if (parts[0] === "v2" && parts.length === 5) {
    const [, kid, iv, tag, ct] = parts;
    const key = allKeys().find((k) => keyId(k) === kid);
    if (!key) throw new Error(`No encryption key with id ${kid} is configured (set ENCRYPTION_KEY_PREVIOUS).`);
    return JSON.parse(open(key, iv, tag, ct)) as T;
  }
  if (parts[0] === "v1" && parts.length === 4) {
    const [, iv, tag, ct] = parts;
    for (const key of allKeys()) {
      try {
        return JSON.parse(open(key, iv, tag, ct)) as T;
      } catch {
        /* try next key */
      }
    }
    throw new Error("Could not decrypt secret with any configured key");
  }
  throw new Error("Unrecognised secret format");
}

/** Does this ciphertext need re-encryption with the current key? */
export function needsReencrypt(payload: string): boolean {
  const parts = payload.split(".");
  return !(parts[0] === "v2" && parts[1] === currentKeyId());
}

export function hmacSha256Hex(secret: string, body: string | Buffer): string {
  return createHmac("sha256", secret).update(body).digest("hex");
}

export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}
