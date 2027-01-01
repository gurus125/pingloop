import { AppShell } from "@/components/app/app-shell";
import { requireUser } from "@/lib/api";
import { VerifyBanner } from "@/components/app/verify-banner";
import { KeyboardShortcuts } from "@/components/app/shortcuts";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const me = await requireUser();
  return (
    <AppShell email={me.user.email}>
      <KeyboardShortcuts />
      {!me.user.email_verified_at && <VerifyBanner email={me.user.email} />}
      {children}
    </AppShell>
  );
}
