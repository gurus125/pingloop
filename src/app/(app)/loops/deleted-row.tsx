"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ContactAvatar } from "@/components/app/badges";
import { relative } from "@/lib/format";

/** A loop in the 30-day restore window. */
export function DeletedRow({ id, name, message, deletedAt }: { id: string; name: string; message: string; deletedAt: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function restore() {
    setBusy(true);
    const res = await fetch(`/api/followups/${id}/restore`, { method: "POST" });
    setBusy(false);
    if (!res.ok) return toast.error("Could not restore this loop");
    toast.success("Loop restored");
    router.push(`/loops/${id}`);
    router.refresh();
  }
  const daysLeft = Math.max(0, 30 - Math.floor((new Date().getTime() - new Date(deletedAt).getTime()) / 86400_000));
  return (
    <div className="flex items-center gap-3 px-4 py-3" data-testid="deleted-row">
      <ContactAvatar name={name} />
      <div className="min-w-0 flex-1">
        <div className="truncate font-medium">{name}</div>
        <p className="truncate text-sm text-muted-foreground">{message}</p>
        <p className="text-[11px] text-muted-foreground">
          Deleted {relative(deletedAt)} · {daysLeft} day{daysLeft === 1 ? "" : "s"} left to restore
        </p>
      </div>
      <Button variant="outline" size="sm" className="h-9 rounded-xl" onClick={restore} disabled={busy}>
        {busy ? <Loader2 className="animate-spin" /> : <RotateCcw />} Restore
      </Button>
    </div>
  );
}
