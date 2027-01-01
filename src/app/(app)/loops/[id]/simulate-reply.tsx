"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { FlaskConical, SendHorizontal, Loader2 } from "lucide-react";
import type { Channel } from "@shared/types";

export function SimulateReply({ followupId, channels }: { followupId: string; channels: Channel[] }) {
  const router = useRouter();
  const [body, setBody] = useState("");
  const [channel, setChannel] = useState<Channel>(channels[0]);
  const [busy, setBusy] = useState(false);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (!body.trim()) return;
    setBusy(true);
    const res = await fetch(`/api/followups/${followupId}/simulate-reply`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ channel, body }),
    });
    const json = await res.json();
    setBusy(false);
    if (!res.ok) return toast.error(json.error ?? "Could not simulate reply");
    setBody("");
    toast.success(json.completedFollowup ? "Simulated reply received — loop completed" : "Simulated reply received");
    router.refresh();
  }

  return (
    <form onSubmit={send} className="mt-3 rounded-2xl border border-dashed border-warning/50 bg-warning/5 p-3">
      <div className="mb-2 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
        <FlaskConical className="size-3.5 text-warning" /> Mock mode · simulate the contact replying (for testing; recorded as simulated)
      </div>
      <div className="flex gap-2">
        {channels.length > 1 && (
          <select value={channel} onChange={(e) => setChannel(e.target.value as Channel)} className="h-10 rounded-xl border bg-background px-2 text-sm" aria-label="Reply channel">
            {channels.map((c) => (
              <option key={c} value={c}>
                {c === "whatsapp" ? "WhatsApp" : "Email"}
              </option>
            ))}
          </select>
        )}
        <input
          value={body}
          onChange={(e) => setBody(e.target.value)}
          placeholder="Type a pretend reply…"
          aria-label="Simulated reply"
          data-testid="simulate-input"
          className="h-10 flex-1 rounded-xl border bg-background px-3 text-sm outline-none focus:ring-2 focus:ring-ring/30"
        />
        <button type="submit" disabled={busy || !body.trim()} className="flex size-10 items-center justify-center rounded-xl bg-primary text-primary-foreground disabled:opacity-50" aria-label="Send simulated reply">
          {busy ? <Loader2 className="size-4 animate-spin" /> : <SendHorizontal className="size-4" />}
        </button>
      </div>
    </form>
  );
}
