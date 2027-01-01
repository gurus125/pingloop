"use client";
import { Smartphone } from "lucide-react";
import { useClientValue } from "@/hooks/use-client-value";

/** Only visible inside the Android app: shows which server the app talks to and lets the user change it. */
export function NativeServerSetting() {
  const native = useClientValue(() => {
    const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
    return !!cap?.isNativePlatform?.();
  });
  const origin = useClientValue(() => window.location.origin);
  if (!native) return null;
  return (
    <section className="flex items-center justify-between gap-3 rounded-2xl border bg-card p-4 sm:p-5">
      <div className="flex min-w-0 items-center gap-3">
        <Smartphone className="size-5 shrink-0 text-muted-foreground" />
        <div className="min-w-0">
          <h2 className="font-medium">App server</h2>
          <p className="truncate text-xs text-muted-foreground">{origin}</p>
        </div>
      </div>
      <a href="https://localhost/?change=1" className="inline-flex h-9 shrink-0 items-center rounded-xl border px-3 text-sm">
        Change
      </a>
    </section>
  );
}
