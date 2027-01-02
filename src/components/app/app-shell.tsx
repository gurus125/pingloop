"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { LayoutGrid, Repeat, Plus, Users, Settings, History, Plug, LogOut, CalendarDays } from "lucide-react";
import { cn } from "@/lib/utils";
import { Logo, LogoMark } from "@/components/logo";
import { ThemeToggle } from "@/components/theme-toggle";
import { signOut } from "@/lib/client-api";
import { PullToRefresh } from "./pull-to-refresh";
import type { ReactNode } from "react";
import { useT } from "@/i18n/client";
import type { MessageKey } from "@/i18n/translate";

const NAV = [
  { href: "/dashboard", label: "nav.home" as MessageKey, icon: LayoutGrid },
  { href: "/loops", label: "nav.loops" as MessageKey, icon: Repeat },
  { href: "/schedule", label: "nav.schedule" as MessageKey, icon: CalendarDays },
  { href: "/contacts", label: "nav.contacts" as MessageKey, icon: Users },
  { href: "/history", label: "nav.history" as MessageKey, icon: History },
  { href: "/settings/integrations", label: "nav.channels" as MessageKey, icon: Plug },
  { href: "/settings", label: "nav.settings" as MessageKey, icon: Settings, exact: true },
];

const MOBILE_NAV = [
  { href: "/dashboard", label: "nav.home" as MessageKey, icon: LayoutGrid },
  { href: "/loops", label: "nav.loops" as MessageKey, icon: Repeat },
  null, // FAB slot
  { href: "/contacts", label: "nav.contacts" as MessageKey, icon: Users },
  { href: "/settings", label: "nav.settings" as MessageKey, icon: Settings },
];

function isActive(pathname: string, href: string, exact?: boolean) {
  if (exact) return pathname === href;
  if (href === "/settings") return pathname.startsWith("/settings");
  return pathname === href || pathname.startsWith(href + "/");
}

export function AppShell({ children, email }: { children: ReactNode; email: string | null }) {
  const pathname = usePathname();
  const { t } = useT();
  const hideMobileNav = pathname === "/new";

  return (
    <div className="min-h-dvh md:grid md:grid-cols-[240px_1fr]">
      <a href="#main" className="sr-only z-50 rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground focus:not-sr-only focus:fixed focus:top-3 focus:left-3">
        {t("nav.skipToContent")}
      </a>
      {/* Desktop sidebar */}
      <aside className="sticky top-0 hidden h-dvh flex-col border-r bg-sidebar px-3 py-4 md:flex">
        <Link href="/dashboard" className="px-2 pb-5">
          <Logo />
        </Link>
        <Link
          href="/new"
          className="mb-4 flex h-10 items-center justify-center gap-2 rounded-xl bg-primary text-sm font-semibold text-primary-foreground shadow-sm shadow-primary/20 transition hover:brightness-105 active:scale-[0.98]"
        >
          <Plus className="size-4" /> {t("common.newFollowup")}
        </Link>
        <nav className="flex flex-1 flex-col gap-0.5">
          {NAV.map((item) => {
            const active = isActive(pathname, item.href, item.exact);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  "flex h-9 items-center gap-3 rounded-lg px-3 text-sm text-sidebar-foreground/75 transition-colors hover:bg-sidebar-accent hover:text-sidebar-foreground",
                  active && "bg-sidebar-accent font-medium text-sidebar-accent-foreground",
                )}
              >
                <item.icon className="size-4" />
                {t(item.label)}
              </Link>
            );
          })}
        </nav>
        <div className="space-y-3 border-t pt-3">
          <ThemeToggle className="w-full justify-between" />
          <div className="flex items-center justify-between gap-2 px-1">
            <span className="truncate text-xs text-muted-foreground" title={email ?? ""}>
              {email}
            </span>
            <button onClick={signOut} className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground" aria-label={t("nav.signOut")}>
              <LogOut className="size-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main */}
      <div className="flex min-h-dvh min-w-0 flex-col">
        <header className={cn("pt-safe sticky top-0 z-30 border-b bg-background/85 backdrop-blur-lg md:hidden", hideMobileNav && "hidden")}>
          <div className="flex h-12 items-center justify-between px-4">
            <Link href="/dashboard" className="flex items-center gap-2 font-semibold tracking-tight">
              <LogoMark className="size-6" /> PingLoop
            </Link>
            <Link href="/history" className="rounded-md p-2 text-muted-foreground" aria-label={t("nav.messageHistory")}>
              <History className="size-5" />
            </Link>
          </div>
        </header>
        <main id="main" tabIndex={-1} className={cn("min-w-0 flex-1 outline-none", !hideMobileNav && "pb-24 md:pb-0")}>
          <PullToRefresh>{children}</PullToRefresh>
        </main>
      </div>

      {/* Mobile bottom nav */}
      {!hideMobileNav && (
        <nav className="pb-safe fixed inset-x-0 bottom-0 z-40 border-t bg-background/90 backdrop-blur-lg md:hidden">
          <div className="mx-auto grid h-16 max-w-md grid-cols-5 items-center">
            {MOBILE_NAV.map((item, i) =>
              item ? (
                <Link
                  key={item.href}
                  href={item.href}
                  className={cn(
                    "flex flex-col items-center gap-0.5 text-[10px] font-medium text-muted-foreground transition-colors",
                    isActive(pathname, item.href) && "text-primary",
                  )}
                >
                  <item.icon className="size-5" />
                  {t(item.label)}
                </Link>
              ) : (
                <div key={i} className="flex justify-center">
                  <Link
                    href="/new"
                    aria-label={t("common.newFollowup")}
                    className="-mt-6 flex size-14 items-center justify-center rounded-2xl bg-primary text-primary-foreground shadow-lg shadow-primary/30 ring-4 ring-background transition active:scale-95"
                  >
                    <Plus className="size-6" strokeWidth={2.5} />
                  </Link>
                </div>
              ),
            )}
          </div>
        </nav>
      )}
    </div>
  );
}

export function PageHeader({ title, description, action }: { title: string; description?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex items-end justify-between gap-4 pb-5">
      <div className="min-w-0">
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
      </div>
      {action}
    </div>
  );
}

export function PageContainer({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("mx-auto w-full max-w-5xl px-4 py-5 md:px-8 md:py-8", className)}>{children}</div>;
}
