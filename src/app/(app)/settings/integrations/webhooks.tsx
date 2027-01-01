"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Copy, Loader2, Send, Trash2, Webhook } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { apiJson } from "@/lib/client-api";
import { relative } from "@/lib/format";

export interface Endpoint {
  id: string;
  url: string;
  events: string[];
  enabled: boolean;
  last_status: number | null;
  last_error: string | null;
  last_delivery_at: string | null;
  failed_deliveries: number;
}

export function OutgoingWebhooks({ items }: { items: Endpoint[] }) {
  const router = useRouter();
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [secret, setSecret] = useState<string | null>(null);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setBusy("add");
    const r = await apiJson<{ secret: string }>("/api/webhook-endpoints", "POST", { url });
    setBusy(null);
    if (!r.ok) return toast.error(r.data.error ?? "Could not add endpoint");
    setSecret(r.data.secret);
    setUrl("");
    router.refresh();
  }
  async function test(id: string) {
    setBusy(id);
    const r = await apiJson<{ ok: boolean; status: number | null; error: string | null }>(`/api/webhook-endpoints/${id}/test`);
    setBusy(null);
    if (r.ok && r.data.ok) toast.success(`Ping delivered (HTTP ${r.data.status})`);
    else toast.error(`Ping failed: ${r.data.error ?? r.data.status ?? "unknown error"}`);
    router.refresh();
  }
  async function remove(id: string) {
    if (!window.confirm("Remove this webhook endpoint?")) return;
    const r = await apiJson(`/api/webhook-endpoints/${id}`, "DELETE");
    if (!r.ok) return toast.error(r.data.error ?? "Could not remove");
    router.refresh();
  }

  return (
    <section className="rounded-2xl border bg-card" data-testid="webhooks-card">
      <div className="flex items-center gap-3 border-b p-4">
        <span className="flex size-10 items-center justify-center rounded-xl bg-muted">
          <Webhook className="size-5 text-muted-foreground" />
        </span>
        <div>
          <h2 className="font-semibold">Outgoing webhooks</h2>
          <p className="text-xs text-muted-foreground">Notify your CRM or automations when a reply arrives, a loop closes, or a message fails.</p>
        </div>
      </div>
      <div className="space-y-3 p-4">
        {secret && (
          <div className="space-y-1.5 rounded-xl border border-warning/40 bg-warning/5 p-3 text-sm" data-testid="webhook-secret">
            <p className="font-medium">Signing secret — copy it now, it won&apos;t be shown again.</p>
            <div className="flex gap-1.5">
              <code className="flex-1 truncate rounded-lg border bg-background px-2.5 py-2 font-mono text-[11px]">{secret}</code>
              <Button type="button" variant="outline" size="icon" className="size-8" aria-label="Copy secret" onClick={() => navigator.clipboard?.writeText(secret)}>
                <Copy />
              </Button>
            </div>
            <p className="text-[11px] text-muted-foreground">
              Verify each request: header <code>PingLoop-Signature: t=…,v1=…</code> is HMAC-SHA256 of <code>{"<t>.<raw body>"}</code> with this secret.
            </p>
          </div>
        )}
        {items.map((e) => (
          <div key={e.id} className="flex items-center gap-3 rounded-xl border p-3" data-testid="webhook-row">
            <div className="min-w-0 flex-1">
              <div className="truncate font-mono text-xs">{e.url}</div>
              <div className="text-[11px] text-muted-foreground">
                {e.events.join(", ")}
                {e.last_delivery_at && ` · last ${e.last_error ? `failed (${e.last_error})` : `OK ${e.last_status}`} ${relative(e.last_delivery_at)}`}
                {e.failed_deliveries > 0 && ` · ${e.failed_deliveries} failed`}
              </div>
            </div>
            <Button variant="outline" size="sm" className="h-8" onClick={() => test(e.id)} disabled={!!busy}>
              {busy === e.id ? <Loader2 className="animate-spin" /> : <Send />} Test
            </Button>
            <Button variant="ghost" size="icon" className="size-8 text-muted-foreground" aria-label="Remove endpoint" onClick={() => remove(e.id)}>
              <Trash2 />
            </Button>
          </div>
        ))}
        <form onSubmit={add} className="flex gap-2">
          <Input type="url" required value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://your-app.com/hooks/pingloop" aria-label="Webhook URL" className="h-9" />
          <Button type="submit" className="h-9" disabled={busy === "add"}>
            {busy === "add" && <Loader2 className="animate-spin" />} Add
          </Button>
        </form>
      </div>
    </section>
  );
}
