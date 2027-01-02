"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { BellRing, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useT } from "@/i18n/client";
import { nativeHelpers } from "@/lib/native";

const DISMISSED_KEY = "pl_push_optin_dismissed";

async function pushPlugin() {
  const n = await nativeHelpers();
  if (!n || !(await n.pushConfigured().catch(() => ({ configured: false }))).configured) return null;
  return (await import("@capacitor/push-notifications")).PushNotifications;
}

/**
 * Android app only, and only in builds with a Firebase project: keeps this device's push token
 * registered with the API and opens the right loop when a reply notification is tapped.
 */
export function PushRegistrar() {
  const router = useRouter();
  useEffect(() => {
    const subs: Array<{ remove: () => Promise<void> }> = [];
    let alive = true;
    void (async () => {
      const Push = await pushPlugin();
      if (!Push || !alive) return;
      subs.push(
        await Push.addListener("registration", ({ value }) => {
          void fetch("/api/devices", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: value, platform: "android" }) });
        }),
        await Push.addListener("pushNotificationActionPerformed", ({ notification }) => {
          const url = (notification.data as { url?: unknown } | undefined)?.url;
          if (typeof url === "string" && url.startsWith("/") && !url.startsWith("//")) router.push(url);
        }),
      );
      // Refresh the token on every start once permission was given (tokens rotate).
      if ((await Push.checkPermissions()).receive === "granted") await Push.register();
    })().catch(() => {});
    return () => {
      alive = false;
      subs.forEach((s) => void s.remove());
    };
  }, [router]);
  return null;
}

/** Dashboard card asking for notification permission (only when it hasn't been decided yet). */
export function PushOptIn() {
  const { t } = useT();
  const [show, setShow] = useState(false);
  useEffect(() => {
    let alive = true;
    void (async () => {
      if (localStorage.getItem(DISMISSED_KEY)) return;
      const Push = await pushPlugin();
      if (!Push) return;
      const { receive } = await Push.checkPermissions();
      if (alive && (receive === "prompt" || receive === "prompt-with-rationale")) setShow(true);
    })().catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  if (!show) return null;

  async function enable() {
    const Push = await pushPlugin();
    if (!Push) return;
    const { receive } = await Push.requestPermissions();
    setShow(false);
    if (receive === "granted") {
      await Push.register();
      toast.success(t("push.enabled"));
    } else toast(t("push.denied"));
  }

  return (
    <div className="mb-5 flex items-center gap-3 rounded-2xl border bg-card p-4" data-testid="push-optin">
      <BellRing className="size-5 shrink-0 text-primary" />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">{t("push.title")}</p>
        <p className="text-xs text-muted-foreground">{t("push.hint")}</p>
      </div>
      <Button size="sm" className="h-9 rounded-xl" onClick={enable}>
        {t("push.turnOn")}
      </Button>
      <button
        type="button"
        aria-label={t("push.notNow")}
        className="flex size-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted"
        onClick={() => {
          localStorage.setItem(DISMISSED_KEY, "1");
          setShow(false);
        }}
      >
        <X className="size-4" />
      </button>
    </div>
  );
}
