"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { apiJson } from "@/lib/client-api";

/** Import contacts from a CSV file (header row with Name and Phone and/or Email). */
export function ImportCsvButton() {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) return toast.error("That file is larger than 2 MB");
    setBusy(true);
    const r = await apiJson<{ created: number; updated: number; skipped: number; errorCount: number; errors: { row: number; error: string }[] }>(
      "/api/contacts/import",
      "POST",
      { csv: await file.text() },
    );
    setBusy(false);
    if (!r.ok) return toast.error(r.data.error ?? "Import failed");
    const d = r.data;
    toast.success(`Imported ${d.created} new contact${d.created === 1 ? "" : "s"}${d.updated ? `, updated ${d.updated}` : ""}${d.skipped ? `, ${d.skipped} already existed` : ""}`, {
      description: d.errorCount ? `${d.errorCount} row(s) skipped: ${d.errors.slice(0, 3).map((x) => `row ${x.row}: ${x.error}`).join("; ")}` : undefined,
    });
    router.refresh();
  }

  return (
    <>
      <input ref={input} type="file" accept=".csv,text/csv" className="hidden" onChange={onFile} aria-label="CSV file" data-testid="csv-input" />
      <Button variant="outline" size="sm" className="h-9 rounded-xl" onClick={() => input.current?.click()} disabled={busy} title="CSV with columns: Name, Phone, Email, Notes">
        {busy ? <Loader2 className="animate-spin" /> : <Upload />} Import
      </Button>
    </>
  );
}
