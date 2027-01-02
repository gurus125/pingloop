"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Ban, Mail, MessageCircle, Trash2, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { apiJson } from "@/lib/client-api";
import { relative } from "@/lib/format";

export interface Suppression {
  id: string;
  channel: "whatsapp" | "email";
  address: string;
  reason: "opt_out" | "unsubscribe" | "hard_bounce" | "complaint" | "manual";
  created_at: string | Date;
}

const REASON: Record<Suppression["reason"], string> = {
  opt_out: "Replied STOP",
  unsubscribe: "Unsubscribed",
  hard_bounce: "Bounced",
  complaint: "Marked as spam",
  manual: "Added by you",
};

export function SuppressionList({ items }: { items: Suppression[] }) {
  const router = useRouter();
  const [address, setAddress] = useState("");
  const [busy, setBusy] = useState(false);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    const channel = address.includes("@") ? "email" : "whatsapp";
    setBusy(true);
    const r = await apiJson("/api/suppressions", "POST", { channel, address });
    setBusy(false);
    if (!r.ok) return toast.error(r.data.error ?? "Could not add");
    setAddress("");
    toast.success("Added to do-not-contact list");
    router.refresh();
  }

  async function remove(s: Suppression) {
    const ok = window.confirm(
      s.reason === "manual"
        ? `Remove ${s.address} from the list?`
        : `Only remove ${s.address} if they have explicitly agreed to hear from you again. Continue?`,
    );
    if (!ok) return;
    const r = await apiJson(`/api/suppressions/${s.id}`, "DELETE");
    if (!r.ok) return toast.error(r.data.error ?? "Could not remove");
    toast.success("Removed");
    router.refresh();
  }

  return (
    <div className="space-y-4">
      <form onSubmit={add} className="flex gap-2">
        <Input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="+91 98765 43210 or name@company.com" aria-label="Number or email to block" className="h-10" />
        <Button type="submit" disabled={busy || address.trim().length < 3} className="h-10">
          {busy ? <Loader2 className="animate-spin" /> : <Ban />} Block
        </Button>
      </form>
      {items.length ? (
        <div className="divide-y overflow-hidden rounded-2xl border bg-card">
          {items.map((s) => (
            <div key={s.id} className="flex items-center gap-3 px-4 py-3" data-testid="suppression-row">
              {s.channel === "whatsapp" ? <MessageCircle className="size-4 text-[#1fa855]" /> : <Mail className="size-4 text-info" />}
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium">{s.address}</div>
                <div className="text-xs text-muted-foreground">
                  {REASON[s.reason]} · {relative(s.created_at)}
                </div>
              </div>
              <Button variant="ghost" size="icon" className="size-8 text-muted-foreground" aria-label={`Remove ${s.address}`} onClick={() => remove(s)}>
                <Trash2 />
              </Button>
            </div>
          ))}
        </div>
      ) : (
        <p className="rounded-2xl border border-dashed p-6 text-center text-sm text-muted-foreground">Nobody has opted out. When someone replies STOP or unsubscribes, they appear here.</p>
      )}
    </div>
  );
}
