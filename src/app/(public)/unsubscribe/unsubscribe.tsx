"use client";
import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { CheckCircle2, Loader2, MailX } from "lucide-react";
import { apiJson } from "@/lib/client-api";

interface Info {
  email: string;
  sender: string | null;
  unsubscribed: boolean;
}

// Shown to the *recipient* of a follow-up email. One tap stops every follow-up from that sender.
export function Unsubscribe() {
  const token = useSearchParams().get("token") ?? "";
  const [info, setInfo] = useState<Info | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/unsubscribe?token=${encodeURIComponent(token)}`)
      .then((r) => r.json().then((j) => ({ ok: r.ok, j })))
      .then(({ ok, j }) => {
        if (cancelled) return;
        if (ok) setInfo(j);
        else setError(j.error ?? "This link is invalid.");
      })
      .catch(() => !cancelled && setError("Couldn't load this page. Try again."));
    return () => {
      cancelled = true;
    };
  }, [token]);

  async function confirm() {
    setBusy(true);
    const r = await apiJson(`/api/unsubscribe?token=${encodeURIComponent(token)}`, "POST", {});
    setBusy(false);
    if (!r.ok) return setError(r.data.error ?? "Something went wrong");
    setDone(true);
  }

  return (
    <div className="mx-auto mt-10 max-w-sm rounded-2xl border bg-card p-6 text-center">
      {error ? (
        <>
          <MailX className="mx-auto size-10 text-muted-foreground" />
          <p className="mt-3 text-sm text-muted-foreground">{error}</p>
        </>
      ) : !info ? (
        <Loader2 className="mx-auto size-6 animate-spin text-muted-foreground" />
      ) : done || info.unsubscribed ? (
        <>
          <CheckCircle2 className="mx-auto size-10 text-primary" />
          <h1 className="mt-3 text-lg font-semibold">You&apos;re unsubscribed</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {info.email} won&apos;t receive any more follow-up emails{info.sender ? ` from ${info.sender}` : ""}.
          </p>
        </>
      ) : (
        <>
          <MailX className="mx-auto size-10 text-muted-foreground" />
          <h1 className="mt-3 text-lg font-semibold">Stop these follow-ups?</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {info.email} will no longer receive follow-up emails{info.sender ? ` from ${info.sender}` : ""} sent through PingLoop.
          </p>
          <button onClick={confirm} disabled={busy} className="mt-5 inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-primary font-semibold text-primary-foreground">
            {busy && <Loader2 className="size-4 animate-spin" />} Unsubscribe
          </button>
        </>
      )}
    </div>
  );
}
