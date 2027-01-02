"use client";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Fingerprint } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { useT } from "@/i18n/client";
import { APP_LOCK_KEY, nativeHelpers } from "@/lib/native";

/** Settings → Security: turn the app lock on/off (Android app only; hidden in browsers). */
export function AppLockSetting() {
  const { t } = useT();
  const [state, setState] = useState<{ native: boolean; available: boolean; enabled: boolean } | null>(null);

  useEffect(() => {
    let alive = true;
    void nativeHelpers().then(async (n) => {
      if (!alive) return;
      if (!n) return setState({ native: false, available: false, enabled: false });
      const s = await n.biometricStatus().catch(() => ({ available: false, reason: "unsupported" }));
      if (alive) setState({ native: true, available: s.available, enabled: localStorage.getItem(APP_LOCK_KEY) === "1" });
    });
    return () => {
      alive = false;
    };
  }, []);

  if (!state?.native) return null;

  async function toggle(next: boolean) {
    const n = await nativeHelpers();
    if (!n) return;
    try {
      await n.authenticate({ title: t(next ? "lock.confirmOn" : "lock.confirmOff") });
    } catch {
      return; // cancelled: leave the setting as it was
    }
    if (next) localStorage.setItem(APP_LOCK_KEY, "1");
    else localStorage.removeItem(APP_LOCK_KEY);
    await n.setSecureScreen({ enabled: next }).catch(() => {});
    setState((s) => (s ? { ...s, enabled: next } : s));
    toast.success(t(next ? "lock.enabledToast" : "lock.disabledToast"));
  }

  return (
    <section className="flex items-center gap-3 rounded-2xl border bg-card p-4 sm:p-5" data-testid="app-lock-setting">
      <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
        <Fingerprint className="size-5" />
      </span>
      <div className="min-w-0 flex-1">
        <h2 className="font-medium">{t("lock.settingTitle")}</h2>
        <p className="text-xs text-muted-foreground">{state.available ? t("lock.settingHint") : t("lock.unavailable")}</p>
      </div>
      <Switch checked={state.enabled} onCheckedChange={toggle} disabled={!state.available} aria-label={t("lock.settingTitle")} data-testid="app-lock-toggle" />
    </section>
  );
}
