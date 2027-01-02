import type { Metadata } from "next";
import { CloudOff } from "lucide-react";

export const metadata: Metadata = { title: "Offline", robots: { index: false } };

export default function OfflinePage() {
  return (
    <div className="mx-auto mt-16 max-w-sm text-center">
      <CloudOff className="mx-auto size-10 text-muted-foreground" />
      <h1 className="mt-4 text-xl font-semibold">You&apos;re offline</h1>
      <p className="mt-2 text-sm text-muted-foreground">PingLoop needs a connection to show your loops. They keep running on the server while you&apos;re away.</p>
      <a href="/dashboard" className="mt-6 inline-flex h-10 items-center rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground">
        Try again
      </a>
    </div>
  );
}
