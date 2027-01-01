import type { Metadata } from "next";
import Link from "next/link";
import { Ban, ChevronRight, Plug, ShieldCheck } from "lucide-react";
import { api, requireUser } from "@/lib/api";
import type { IntegrationView } from "@shared/types";
import { PageContainer, PageHeader } from "@/components/app/app-shell";
import { ThemeToggle } from "@/components/theme-toggle";
import { MockBadge } from "@/components/app/badges";
import { ProfileForm } from "./profile-form";
import { SignOutButton } from "./sign-out";
import { NativeServerSetting } from "./native-server";

export const metadata: Metadata = { title: "Settings" };

export default async function SettingsPage() {
  const [{ user, profile }, { integrations }] = await Promise.all([requireUser(), api<{ integrations: IntegrationView[] }>("/api/integrations")]);
  const chan = (t: "whatsapp" | "email") => integrations.find((i) => i.type === t);
  return (
    <PageContainer className="max-w-2xl">
      <PageHeader title="Settings" />
      <div className="space-y-6">
        <Link href="/settings/integrations" className="flex items-center gap-3 rounded-2xl border bg-card p-4 transition hover:bg-muted/40">
          <span className="flex size-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
            <Plug className="size-5" />
          </span>
          <span className="flex-1">
            <span className="block font-medium">Channels</span>
            <span className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              WhatsApp: {chan("whatsapp")?.mode === "live" ? "Live" : <MockBadge />} · Email: {chan("email")?.mode === "live" ? "Live" : <MockBadge />}
            </span>
          </span>
          <ChevronRight className="size-4 text-muted-foreground" />
        </Link>

        <Link href="/settings/do-not-contact" className="flex items-center gap-3 rounded-2xl border bg-card p-4 transition hover:bg-muted/40">
          <span className="flex size-10 items-center justify-center rounded-xl bg-muted text-muted-foreground">
            <Ban className="size-5" />
          </span>
          <span className="flex-1">
            <span className="block font-medium">Do-not-contact list</span>
            <span className="block text-xs text-muted-foreground">Opt-outs, unsubscribes and bounces — never messaged</span>
          </span>
          <ChevronRight className="size-4 text-muted-foreground" />
        </Link>

        <section className="rounded-2xl border bg-card p-4 sm:p-5">
          <h2 className="mb-4 font-medium">Profile & defaults</h2>
          <ProfileForm
            email={user.email}
            profile={{
              fullName: profile.full_name ?? "",
              timezone: profile.timezone,
              defaultChannels: profile.default_channels as ("whatsapp" | "email")[],
              defaultIntervalMinutes: profile.default_interval_minutes,
              quietHoursStart: profile.quiet_hours_start,
              quietHoursEnd: profile.quiet_hours_end,
              businessDaysOnly: profile.business_days_only,
              emailSignature: profile.email_signature ?? "",
            }}
          />
        </section>

        <section className="flex items-center justify-between rounded-2xl border bg-card p-4 sm:p-5">
          <div>
            <h2 className="font-medium">Appearance</h2>
            <p className="text-xs text-muted-foreground">Light, dark, or follow your device.</p>
          </div>
          <ThemeToggle />
        </section>

        <Link href="/settings/security" className="flex items-center gap-3 rounded-2xl border bg-card p-4 transition hover:bg-muted/40">
          <span className="flex size-10 items-center justify-center rounded-xl bg-muted text-muted-foreground">
            <ShieldCheck className="size-5" />
          </span>
          <span className="flex-1">
            <span className="block font-medium">Security & data</span>
            <span className="block text-xs text-muted-foreground">Signed-in devices, export your data, delete account</span>
          </span>
          <ChevronRight className="size-4 text-muted-foreground" />
        </Link>

        <section className="flex items-center justify-between rounded-2xl border bg-card p-4 sm:p-5">
          <div>
            <h2 className="font-medium">Account</h2>
            <p className="text-xs text-muted-foreground">{user.email}</p>
          </div>
          <div className="flex gap-2">
            <Link href="/settings/password" className="inline-flex h-9 items-center rounded-xl border px-3 text-sm">
              Change password
            </Link>
            <SignOutButton />
          </div>
        </section>
        <NativeServerSetting />
        <p className="text-center text-xs text-muted-foreground">
          PingLoop {process.env.NEXT_PUBLIC_APP_VERSION ? `v${process.env.NEXT_PUBLIC_APP_VERSION}` : ""} · One touch. Every follow-up handled. ·{" "}
          <Link href="/privacy" className="underline underline-offset-2">
            Privacy
          </Link>{" "}
          ·{" "}
          <Link href="/terms" className="underline underline-offset-2">
            Terms
          </Link>
        </p>
      </div>
    </PageContainer>
  );
}
