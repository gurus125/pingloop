import { AppShell } from "@/components/app/app-shell";
import { requireUser } from "@/lib/api";
import { VerifyBanner } from "@/components/app/verify-banner";
import { KeyboardShortcuts } from "@/components/app/shortcuts";
import { LocaleSync } from "@/components/language-switcher";
import { AppLock } from "@/components/app/app-lock";
import { PushRegistrar } from "@/components/app/push-registrar";
import { getLocale } from "@/i18n/server";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const [me, locale] = await Promise.all([requireUser(), getLocale()]);
  return (
    <AppShell email={me.user.email}>
      <LocaleSync profileLocale={me.profile.locale ?? "en"} current={locale} />
      <AppLock />
      <PushRegistrar />
      <KeyboardShortcuts />
      {!me.user.email_verified_at && <VerifyBanner email={me.user.email} />}
      {children}
    </AppShell>
  );
}
