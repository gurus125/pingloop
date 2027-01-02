"use client";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { FileText, Loader2, Paperclip, X } from "lucide-react";
import type { AttachmentMeta } from "@shared/types";
import { useT } from "@/i18n/client";

const MAX_BYTES = 5 * 1024 * 1024;
const SERVER_TYPES = ["image/jpeg", "image/png", "application/pdf"];

export function formatBytes(n: number) {
  return n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/**
 * Photos over 1.5 MB, and formats WhatsApp can't take (WebP, GIF…), become a JPEG of at most
 * 2048 px before upload. PDFs and small JPEG/PNG files are sent as they are.
 */
async function prepare(file: File): Promise<{ blob: Blob; name: string }> {
  if (file.type === "application/pdf" || /\.pdf$/i.test(file.name)) return { blob: file, name: file.name };
  const convert = !["image/jpeg", "image/png"].includes(file.type);
  if (!convert && file.size <= 1.5 * 1024 * 1024) return { blob: file, name: file.name };
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) return { blob: file, name: file.name }; // the server explains what's accepted
  const scale = Math.min(1, 2048 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) return { blob: file, name: file.name };
  ctx.fillStyle = "#ffffff"; // transparent PNG → white, not black, in the JPEG
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.85));
  return blob ? { blob, name: `${file.name.replace(/\.[^.]+$/, "") || "photo"}.jpg` } : { blob: file, name: file.name };
}

export function AttachmentPicker({
  value,
  onChange,
  whatsapp,
}: {
  value: AttachmentMeta | null;
  onChange: (a: AttachmentMeta | null) => void;
  whatsapp: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const { t } = useT();

  async function pick(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    try {
      const { blob, name } = await prepare(file);
      if (blob.size > MAX_BYTES) return void toast.error("Files can be up to 5 MB");
      const res = await fetch("/api/attachments", {
        method: "POST",
        headers: { "Content-Type": SERVER_TYPES.includes(blob.type) ? blob.type : "application/octet-stream", "X-Filename": encodeURIComponent(name) },
        body: blob,
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) return void toast.error(json.error ?? "Could not attach the file");
      if (value) void fetch(`/api/attachments/${value.id}`, { method: "DELETE" }).catch(() => {});
      onChange(json.attachment);
    } catch {
      toast.error("Network error — the file wasn't attached");
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }

  function remove() {
    if (value) void fetch(`/api/attachments/${value.id}`, { method: "DELETE" }).catch(() => {});
    onChange(null);
  }

  return (
    <div className="ml-auto max-w-[92%] space-y-1">
      <input
        ref={input}
        type="file"
        accept="image/jpeg,image/png,image/webp,application/pdf"
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => pick(e.target.files?.[0])}
        data-testid="attachment-input"
      />
      {value ? (
        <div className="flex items-center gap-2 rounded-xl border bg-card p-1.5 pr-1" data-testid="attachment-chip">
          {value.mime_type === "application/pdf" ? (
            <span className="flex size-10 items-center justify-center rounded-lg bg-destructive/10">
              <FileText className="size-5 text-destructive" />
            </span>
          ) : (
            // eslint-disable-next-line @next/next/no-img-element -- private, authenticated file
            <img src={`/api/attachments/${value.id}`} alt="" className="size-10 rounded-lg object-cover" />
          )}
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium">{value.filename}</span>
            <span className="block text-[11px] text-muted-foreground">{formatBytes(value.size_bytes)} · {t("composer.sentWithFirst")}</span>
          </span>
          <button type="button" onClick={remove} className="flex size-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground" aria-label={t("composer.removeAttachment")}>
            <X className="size-4" />
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => input.current?.click()}
          disabled={busy}
          className="ml-auto flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-60"
          data-testid="attach"
        >
          {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Paperclip className="size-3.5" />}
          {busy ? t("composer.attaching") : t("composer.attach")}
        </button>
      )}
      {value && whatsapp && (
        <p className="text-right text-[11px] text-muted-foreground">
          {t("composer.whatsappFileHint")}
        </p>
      )}
    </div>
  );
}
