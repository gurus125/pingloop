import { AppShell } from "@/components/app/app-shell";
import { requireUser } from "@/lib/api";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const me = await requireUser();
  return <AppShell email={me.user.email}>{children}</AppShell>;
}
