"use client";
import { useState } from "react";
import { useClientValue } from "@/hooks/use-client-value";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { minutesToHHMM, hhmmToMinutes } from "@shared/send-window";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

const COMMON_TZ = ["UTC", "Asia/Kolkata", "Asia/Dubai", "Asia/Singapore", "Europe/London", "Europe/Berlin", "America/New_York", "America/Chicago", "America/Los_Angeles", "Australia/Sydney"];
const INTERVALS = [
  { label: "1 hour", v: 60 },
  { label: "4 hours", v: 240 },
  { label: "1 day", v: 1440 },
  { label: "2 days", v: 2880 },
  { label: "1 week", v: 10080 },
];

export function ProfileForm({
  email,
  profile,
}: {
  email: string | null;
  profile: {
    fullName: string;
    timezone: string;
    defaultChannels: ("whatsapp" | "email")[];
    defaultIntervalMinutes: number;
    quietHoursStart: number | null;
    quietHoursEnd: number | null;
    businessDaysOnly: boolean;
    emailSignature: string;
  };
}) {
  const router = useRouter();
  const [fullName, setFullName] = useState(profile.fullName);
  const [timezone, setTimezone] = useState(profile.timezone);
  const [channels, setChannels] = useState(profile.defaultChannels);
  const [interval, setInterval_] = useState(profile.defaultIntervalMinutes);
  const [quietOn, setQuietOn] = useState(profile.quietHoursStart != null && profile.quietHoursEnd != null);
  const [quietStart, setQuietStart] = useState(minutesToHHMM(profile.quietHoursStart) || "21:00");
  const [quietEnd, setQuietEnd] = useState(minutesToHHMM(profile.quietHoursEnd) || "08:00");
  const [businessDaysOnly, setBusinessDaysOnly] = useState(profile.businessDaysOnly);
  const [signature, setSignature] = useState(profile.emailSignature);
  const [saving, setSaving] = useState(false);
  const deviceTz = useClientValue(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
  const zones = [...new Set([timezone, ...(deviceTz ? [deviceTz] : []), ...COMMON_TZ])];

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    const res = await fetch("/api/profile", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        fullName,
        timezone,
        defaultChannels: channels,
        defaultIntervalMinutes: interval,
        quietHoursStart: quietOn ? hhmmToMinutes(quietStart) : null,
        quietHoursEnd: quietOn ? hhmmToMinutes(quietEnd) : null,
        businessDaysOnly,
        emailSignature: signature,
      }),
    });
    setSaving(false);
    if (!res.ok) return toast.error("Could not save");
    toast.success("Saved");
    router.refresh();
  }

  return (
    <form onSubmit={save} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="p-name">Name</Label>
          <Input id="p-name" value={fullName} onChange={(e) => setFullName(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="p-email">Email</Label>
          <Input id="p-email" value={email ?? ""} disabled readOnly />
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="p-tz">Time zone</Label>
        <div className="flex gap-2">
          <select id="p-tz" value={timezone} onChange={(e) => setTimezone(e.target.value)} className="h-9 flex-1 rounded-lg border bg-background px-2 text-sm">
            {zones.map((z) => (
              <option key={z} value={z}>
                {z}
              </option>
            ))}
          </select>
          {deviceTz && deviceTz !== timezone && (
            <Button type="button" variant="outline" className="h-9" onClick={() => setTimezone(deviceTz)}>
              Use device ({deviceTz})
            </Button>
          )}
        </div>
      </div>
      <div className="space-y-1.5">
        <Label>Default channel</Label>
        <div className="flex gap-2">
          {(["whatsapp", "email"] as const).map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setChannels((cur) => (cur.includes(c) ? (cur.length > 1 ? cur.filter((x) => x !== c) : cur) : [...cur, c]))}
              className={cn("h-9 rounded-full border px-3.5 text-sm font-medium text-muted-foreground", channels.includes(c) && "border-transparent bg-primary text-primary-foreground")}
            >
              {c === "whatsapp" ? "WhatsApp" : "Email"}
            </button>
          ))}
        </div>
      </div>
      <div className="space-y-1.5">
        <Label>Default follow-up cadence</Label>
        <div className="flex flex-wrap gap-2">
          {INTERVALS.map((i) => (
            <button
              key={i.v}
              type="button"
              onClick={() => setInterval_(i.v)}
              className={cn("h-9 rounded-full border px-3.5 text-sm font-medium text-muted-foreground", interval === i.v && "border-transparent bg-primary text-primary-foreground")}
            >
              {i.label}
            </button>
          ))}
        </div>
      </div>
      <div className="space-y-3 rounded-xl border p-3">
        <div className="flex items-center justify-between gap-4">
          <div>
            <Label htmlFor="quiet">Quiet hours</Label>
            <p className="text-xs text-muted-foreground">Messages due in this window wait until it ends (your time zone).</p>
          </div>
          <Switch id="quiet" checked={quietOn} onCheckedChange={setQuietOn} />
        </div>
        {quietOn && (
          <div className="flex items-center gap-2 text-sm">
            <Input type="time" aria-label="Quiet hours start" value={quietStart} onChange={(e) => setQuietStart(e.target.value)} className="h-9 w-32" />
            <span className="text-muted-foreground">to</span>
            <Input type="time" aria-label="Quiet hours end" value={quietEnd} onChange={(e) => setQuietEnd(e.target.value)} className="h-9 w-32" />
          </div>
        )}
        <div className="flex items-center justify-between gap-4 border-t pt-3">
          <div>
            <Label htmlFor="bizdays">Business days only</Label>
            <p className="text-xs text-muted-foreground">Don&apos;t send on Saturdays or Sundays.</p>
          </div>
          <Switch id="bizdays" checked={businessDaysOnly} onCheckedChange={setBusinessDaysOnly} />
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="sig">Email signature</Label>
        <Textarea id="sig" rows={3} maxLength={1000} value={signature} onChange={(e) => setSignature(e.target.value)} placeholder={"Priya Sharma\nShipsmith · +91 98765 43210"} />
      </div>
      <Button type="submit" disabled={saving} className="h-9">
        {saving && <Loader2 className="animate-spin" />} Save changes
      </Button>
    </form>
  );
}
