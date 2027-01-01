"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import type { Priority } from "@shared/types";
import type { Props } from "./loop-actions";

function toLocalInput(iso: string | null) {
  if (!iso) return "";
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function EditDialog({ f, onClose }: { f: Props["followup"]; onClose: () => void }) {
  const router = useRouter();
  const [interval, setInterval_] = useState(String(f.intervalMinutes));
  const [deadline, setDeadline] = useState(toLocalInput(f.deadline));
  const [maxAttempts, setMaxAttempts] = useState(String(f.maxAttempts));
  const [priority, setPriority] = useState<Priority>(f.priority);
  const [message, setMessage] = useState(f.followupMessage ?? "");
  const [subject, setSubject] = useState(f.subject ?? "");
  const [stopOnReply, setStopOnReply] = useState(f.stopOnReply);
  const [saving, setSaving] = useState(false);

  async function save() {
    setSaving(true);
    const res = await fetch(`/api/followups/${f.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        intervalMinutes: Number(interval),
        deadline: deadline ? new Date(deadline).toISOString() : null,
        maxAttempts: Number(maxAttempts),
        priority,
        followupMessage: message || null,
        subject: f.hasEmail ? subject || null : undefined,
        stopOnReply,
      }),
    });
    const json = await res.json().catch(() => ({}));
    setSaving(false);
    if (!res.ok) return toast.error(json.error ?? "Could not save");
    toast.success("Schedule updated");
    onClose();
    router.refresh();
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Edit schedule</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="e-int">Every (minutes)</Label>
              <Input id="e-int" type="number" min={1} value={interval} onChange={(e) => setInterval_(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="e-max">Max messages</Label>
              <Input id="e-max" type="number" min={Math.max(1, f.attemptsMade)} max={50} value={maxAttempts} onChange={(e) => setMaxAttempts(e.target.value)} />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="e-dl">Deadline</Label>
            <div className="flex gap-2">
              <Input id="e-dl" type="datetime-local" value={deadline} onChange={(e) => setDeadline(e.target.value)} />
              {deadline && (
                <Button variant="ghost" onClick={() => setDeadline("")}>
                  Clear
                </Button>
              )}
            </div>
          </div>
          <div className="space-y-1.5">
            <Label>Priority</Label>
            <div className="grid grid-cols-4 gap-1 rounded-xl border bg-muted/40 p-1">
              {(["low", "normal", "high", "urgent"] as Priority[]).map((p) => (
                <button
                  key={p}
                  type="button"
                  data-on={priority === p}
                  onClick={() => setPriority(p)}
                  className="h-8 rounded-lg text-xs font-medium capitalize text-muted-foreground data-[on=true]:bg-background data-[on=true]:text-foreground data-[on=true]:shadow-sm"
                >
                  {p}
                </button>
              ))}
            </div>
          </div>
          {f.hasEmail && (
            <div className="space-y-1.5">
              <Label htmlFor="e-sub">Email subject</Label>
              <Input id="e-sub" value={subject} onChange={(e) => setSubject(e.target.value)} />
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="e-msg">Follow-up message</Label>
            <Textarea id="e-msg" rows={3} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Leave empty to repeat the first message" />
          </div>
          <label className="flex items-center justify-between text-sm">
            Stop when they reply
            <Switch checked={stopOnReply} onCheckedChange={setStopOnReply} />
          </label>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} disabled={saving}>
            {saving && <Loader2 className="animate-spin" />} Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
