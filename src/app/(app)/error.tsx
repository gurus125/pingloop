"use client";
import { useEffect } from "react";
import Link from "next/link";
import { CloudOff, RotateCw } from "lucide-react";

export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  const unreachable = /can't be reached|fetch failed|ECONNREFUSED/i.test(error.message);
  return (
    <div className="mx-auto flex min-h-[60dvh] max-w-md flex-col items-center justify-center px-6 text-center" role="alert">
      <div className="mb-4 flex size-14 items-center justify-center rounded-2xl bg-muted text-muted-foreground">
        <CloudOff className="size-7" />
      </div>
      <h1 className="text-xl font-semibold">{unreachable ? "Can't reach PingLoop" : "Something went wrong"}</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        {unreachable
          ? "The server isn't responding. Your follow-ups keep running in the background — nothing is lost."
          : "This screen hit an unexpected error. Your follow-ups are safe and keep running."}
      </p>
      {error.digest && <p className="mt-2 font-mono text-[11px] text-muted-foreground">Ref: {error.digest}</p>}
      <div className="mt-6 flex gap-2">
        <button onClick={reset} className="inline-flex h-10 items-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground">
          <RotateCw className="size-4" /> Try again
        </button>
        <Link href="/dashboard" className="inline-flex h-10 items-center rounded-xl border px-4 text-sm font-medium">
          Home
        </Link>
      </div>
    </div>
  );
}
