"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Fingerprint, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { LogoMark } from "@/components/logo";
import { useT } from "@/i18n/client";
import { APP_LOCK_KEY, nativeHelpers, type PingLoopNative } from "@/lib/native";

/** Back within this long (switching apps to copy a number, say) doesn't ask again. */
const GRACE_MS = 60_000;

/**
 * App lock (Android app only, opt-in from Settings → Security): fingerprint / face / device PIN on
 * launch and after a minute in the background. The screen is covered as soon as the app is
 * hidden, so the Recents thumbnail and the first frame on return never show your loops.
 */
export function AppLock() {
  const { t } = useT();
  const [covered, setCovered] = useState(false);
  const [busy, setBusy] = useState(false);
  const native = useRef<PingLoopNative | null>(null);
  const hiddenAt = useRef<number | null>(null);
  const title = useRef(t("lock.title"));
  useEffect(() => {
    title.current = t("lock.title");
  }, [t]);

  const unlock = useCallback(async () => {
    if (!native.current) return setCovered(false);
    setBusy(true);
    try {
      await native.current.authenticate({ title: title.current });
      setCovered(false);
    } catch {
      // Cancelled or failed: stay locked; the Unlock button tries again.
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    let alive = true;
    const enabled = () => localStorage.getItem(APP_LOCK_KEY) === "1";
    void nativeHelpers().then((n) => {
      if (!alive || !n || !enabled()) return;
      native.current = n;
      void n.setSecureScreen({ enabled: true }).catch(() => {});
      setCovered(true);
      void unlock();
    });
    function onVisibility() {
      if (!native.current || !enabled()) return;
      if (document.visibilityState === "hidden") {
        hiddenAt.current = Date.now();
        setCovered(true);
      } else if (hiddenAt.current !== null) {
        const away = Date.now() - hiddenAt.current;
        hiddenAt.current = null;
        if (away < GRACE_MS) setCovered(false);
        else void unlock();
      }
    }
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      alive = false;
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [unlock]);

  if (!covered) return null;
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="app-lock-title"
      className="fixed inset-0 z-[100] flex flex-col items-center justify-center gap-6 bg-background px-6 text-center"
      data-testid="app-lock"
    >
      <LogoMark className="size-14" />
      <div className="space-y-1">
        <h2 id="app-lock-title" className="text-lg font-semibold">
          {t("lock.locked")}
        </h2>
        <p className="text-sm text-muted-foreground">{t("lock.hint")}</p>
      </div>
      <Button onClick={unlock} disabled={busy} className="h-11 px-6 text-[15px]" data-testid="app-unlock">
        {busy ? <Loader2 className="animate-spin" /> : <Fingerprint />} {t("lock.unlock")}
      </Button>
    </div>
  );
}
