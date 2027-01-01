"use client";
import { useEffect, useState } from "react";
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
  profile: { fullName: string; timezone: string; defaultChannels: ("whatsapp" | "email")[]; defaultIntervalMinutes: number };
}) {
  const router = useRouter();
  const [fullName, setFullName] = useState(profile.fullName);
  const [timezone, setTimezone] = useState(profile.timezone);
  const [channels, setChannels] = useState(profile.defaultChannels);
  const [interval, setInterval_] = useState(profile.defaultIntervalMinutes);
  const [saving, setSaving] = useState(false);
  const [deviceTz, setDeviceTz] = useState<string | null>(null);
  useEffect(() => setDeviceTz(Intl.DateTimeFormat().resolvedOptions().timeZone), []);
  const zones = [...new Set([timezone, ...(deviceTz ? [deviceTz] : []), ...COMMON_TZ])];

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    const res = await fetch("/api/profile", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fullName, timezone, defaultChannels: channels, defaultIntervalMinutes: interval }),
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
          <Label>Email</Label>
          <Input value={email ?? ""} disabled />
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
      <Button type="submit" disabled={saving} className="h-9">
        {saving && <Loader2 className="animate-spin" />} Save changes
      </Button>
    </form>
  );
}
