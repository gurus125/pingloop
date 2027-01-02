"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { useT } from "@/i18n/client";
import { LOCALES, LOCALE_COOKIE, LOCALE_NAMES, type Locale } from "@/i18n/config";

export function setLocaleCookie(l: Locale) {
  document.cookie = `${LOCALE_COOKIE}=${l}; path=/; max-age=31536000; samesite=lax${location.protocol === "https:" ? "; secure" : ""}`;
}

/** English | हिन्दी. Signed in, the choice is also saved to the profile (follows you across devices). */
export function LanguageSwitcher({ saveToProfile = false, className }: { saveToProfile?: boolean; className?: string }) {
  const { locale } = useT();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function choose(l: Locale) {
    if (l === locale || busy) return;
    setBusy(true);
    try {
      if (saveToProfile) {
        const res = await fetch("/api/profile/locale", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ locale: l }) });
        if (!res.ok) return void toast.error("Could not save your language");
      }
      setLocaleCookie(l);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }
  return (
    <div role="group" aria-label="Language / भाषा" className={cn("inline-flex rounded-xl border bg-muted/50 p-0.5", className)}>
      {LOCALES.map((l) => (
        <button
          key={l}
          type="button"
          lang={l}
          aria-pressed={l === locale}
          onClick={() => choose(l)}
          disabled={busy}
          className={cn("h-8 rounded-lg px-3 text-xs font-semibold text-muted-foreground", l === locale && "bg-background text-foreground shadow-sm")}
          data-testid={`lang-${l}`}
        >
          {LOCALE_NAMES[l]}
        </button>
      ))}
    </div>
  );
}

/** Signed in on a new device: adopt the language saved on the profile (once per session). */
export function LocaleSync({ profileLocale, current }: { profileLocale: Locale; current: Locale }) {
  const router = useRouter();
  useEffect(() => {
    if (profileLocale === current) return;
    const key = `pl_locale_synced_${profileLocale}`;
    if (sessionStorage.getItem(key)) return; // never loop if cookies are blocked
    sessionStorage.setItem(key, "1");
    setLocaleCookie(profileLocale);
    router.refresh();
  }, [profileLocale, current, router]);
  return null;
}
