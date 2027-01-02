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
import dynamic from "next/dynamic";
import type { FollowupStatus, Priority } from "@shared/types";

// Rarely used: loaded on demand to keep the loop screen's JavaScript small.
const EditDialog = dynamic(() => import("./edit-dialog").then((m) => m.EditDialog), { ssr: false });

export interface Props {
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

export function LoopActions({ followup: f }: Props) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<null | "cancel" | "delete">(null);
  const [editOpen, setEditOpen] = useState(false);
  // Optimistic status for pause/resume: flips instantly, rolls back if the API refuses.
  const [optimistic, setOptimistic] = useState<FollowupStatus | null>(null);
  const status = optimistic ?? f.status;
  const open = status === "active" || status === "paused";

  async function act(action: string, label: string) {
    if (action === "pause") setOptimistic("paused");
    if (action === "resume") setOptimistic("active");
    setBusy(action);
    const res = await fetch(`/api/followups/${f.id}/actions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action }),
    });
    const json = await res.json().catch(() => ({}));
    setBusy(null);
    if (!res.ok) {
      setOptimistic(null);
      return toast.error(json.error ?? "Action failed");
    }
    toast.success(label);
    router.refresh();
  }

  async function del() {
    setBusy("delete");
    const res = await fetch(`/api/followups/${f.id}`, { method: "DELETE" });
    setBusy(null);
    if (!res.ok) return toast.error("Could not delete");
    const id = f.id;
    toast.success("Loop deleted", {
      description: "It stopped sending. You can restore it for 30 days from Loops → Deleted.",
      duration: 10_000,
      action: {
        label: "Undo",
        onClick: async () => {
          const r = await fetch(`/api/followups/${id}/restore`, { method: "POST" });
          if (!r.ok) return toast.error("Could not restore");
          toast.success("Loop restored");
          router.push(`/loops/${id}`);
          router.refresh();
        },
      },
    });
    router.replace("/loops");
    router.refresh();
  }

  return (
    <div className="flex items-center gap-1">
      {status === "active" && (
        <Button variant="outline" size="sm" className="h-9 gap-1.5 rounded-xl" onClick={() => act("pause", "Paused — no messages will be sent")} disabled={!!busy} data-testid="pause" aria-label="Pause loop">
          {busy === "pause" ? <Loader2 className="animate-spin" /> : <Pause />} <span className="hidden sm:inline">Pause</span>
        </Button>
      )}
      {status === "paused" && (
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
                : "It stops sending right away and moves to Deleted, where you can restore it for 30 days."}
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
