"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Pause, Play, MoreVertical, Send, CheckCircle2, XCircle, Pencil, Trash2, Loader2, CopyPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import type { FollowupStatus, Priority } from "@shared/types";

interface Props {
  followup: {
    id: string;
    status: FollowupStatus;
    attemptsMade: number;
    maxAttempts: number;
    intervalMinutes: number;
    deadline: string | null;
    priority: Priority;
    followupMessage: string | null;
    subject: string | null;
    stopOnReply: boolean;
    hasEmail: boolean;
  };
}

function toLocalInput(iso: string | null) {
  if (!iso) return "";
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function LoopActions({ followup: f }: Props) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<null | "cancel" | "delete">(null);
  const [editOpen, setEditOpen] = useState(false);
  const open = f.status === "active" || f.status === "paused";

  async function act(action: string, label: string) {
    setBusy(action);
    const res = await fetch(`/api/followups/${f.id}/actions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action }),
    });
    const json = await res.json().catch(() => ({}));
    setBusy(null);
    if (!res.ok) return toast.error(json.error ?? "Action failed");
    toast.success(label);
    router.refresh();
  }

  async function del() {
    setBusy("delete");
    const res = await fetch(`/api/followups/${f.id}`, { method: "DELETE" });
    setBusy(null);
    if (!res.ok) return toast.error("Could not delete");
    toast.success("Loop deleted");
    router.replace("/loops");
    router.refresh();
  }

  return (
    <div className="flex items-center gap-1">
      {f.status === "active" && (
        <Button variant="outline" size="sm" className="h-9 gap-1.5 rounded-xl" onClick={() => act("pause", "Paused — no messages will be sent")} disabled={!!busy} data-testid="pause" aria-label="Pause loop">
          {busy === "pause" ? <Loader2 className="animate-spin" /> : <Pause />} <span className="hidden sm:inline">Pause</span>
        </Button>
      )}
      {f.status === "paused" && (
        <Button size="sm" className="h-9 gap-1.5 rounded-xl" onClick={() => act("resume", "Resumed")} disabled={!!busy} data-testid="resume" aria-label="Resume loop">
          {busy === "resume" ? <Loader2 className="animate-spin" /> : <Play />} <span className="hidden sm:inline">Resume</span>
        </Button>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" className="size-9 rounded-xl" aria-label="More actions" data-testid="more-actions">
            <MoreVertical />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-52">
          {f.status === "active" && f.attemptsMade < f.maxAttempts && (
            <DropdownMenuItem onClick={() => act("send_now", "Sending the next message now")} data-testid="send-now">
              <Send /> Send next message now
            </DropdownMenuItem>
          )}
          {open && (
            <DropdownMenuItem onClick={() => setEditOpen(true)} data-testid="edit">
              <Pencil /> Edit schedule
            </DropdownMenuItem>
          )}
          {(open || f.status === "expired" || f.status === "failed") && (
            <DropdownMenuItem onClick={() => act("complete", "Marked as done")} data-testid="complete">
              <CheckCircle2 /> Mark as done
            </DropdownMenuItem>
          )}
          {open && (
            <DropdownMenuItem onClick={() => setConfirm("cancel")} data-testid="cancel">
              <XCircle /> Cancel loop
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onClick={() => router.push(`/new?from=${f.id}`)} data-testid="duplicate">
            <CopyPlus /> Follow up again
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onClick={() => setConfirm("delete")} data-testid="delete">
            <Trash2 /> Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <AlertDialog open={!!confirm} onOpenChange={(o) => !o && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirm === "cancel" ? "Cancel this loop?" : "Delete this loop?"}</AlertDialogTitle>
            <AlertDialogDescription>
              {confirm === "cancel"
                ? "No more messages will be sent. The history stays available."
                : "This removes the loop and its message history permanently."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep</AlertDialogCancel>
            <AlertDialogAction
              data-testid="confirm"
              onClick={() => (confirm === "cancel" ? act("cancel", "Loop cancelled") : del())}
              className="bg-destructive text-white hover:bg-destructive/90"
            >
              {confirm === "cancel" ? "Cancel loop" : "Delete"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {editOpen && <EditDialog f={f} onClose={() => setEditOpen(false)} />}
    </div>
  );
}

function EditDialog({ f, onClose }: { f: Props["followup"]; onClose: () => void }) {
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
