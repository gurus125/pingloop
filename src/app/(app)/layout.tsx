import { AppShell } from "@/components/app/app-shell";
import { requireUser } from "@/lib/api";
import { VerifyBanner } from "@/components/app/verify-banner";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const me = await requireUser();
  return (
    <AppShell email={me.user.email}>
      {!me.user.email_verified_at && <VerifyBanner email={me.user.email} />}
      {children}
    </AppShell>
  );
}
