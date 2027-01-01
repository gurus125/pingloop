import { formatDistanceToNowStrict, isToday, isTomorrow, isYesterday, format } from "date-fns";
import { TZDate } from "@date-fns/tz";

export function toDate(d: Date | string | null | undefined): Date | null {
  if (!d) return null;
  return d instanceof Date ? d : new Date(d);
}

export function inTz(d: Date, tz?: string): Date {
  if (!tz) return d;
  try {
    return new TZDate(d, tz);
  } catch {
    return d;
  }
}

/** "in 3 hours" / "5 min ago" */
export function relative(d: Date | string | null | undefined): string {
  const date = toDate(d);
  if (!date) return "—";
  const diff = date.getTime() - Date.now();
  if (Math.abs(diff) < 45_000) return diff >= 0 ? "in a moment" : "just now";
  const s = formatDistanceToNowStrict(date, { roundingMethod: "round" })
    .replace(" minutes", " min")
    .replace(" minute", " min")
    .replace(" seconds", "s")
    .replace(" hours", "h")
    .replace(" hour", "h");
  return diff >= 0 ? `in ${s}` : `${s} ago`;
}

/** "Today 14:05", "Tomorrow 09:00", "Mon 3 Feb, 10:00" */
export function smartDate(d: Date | string | null | undefined, tz?: string): string {
  const date = toDate(d);
  if (!date) return "—";
  const z = inTz(date, tz);
  const t = format(z, "HH:mm");
  if (isToday(z)) return `Today ${t}`;
  if (isTomorrow(z)) return `Tomorrow ${t}`;
  if (isYesterday(z)) return `Yesterday ${t}`;
  const sameYear = z.getFullYear() === new Date().getFullYear();
  return format(z, sameYear ? "EEE d MMM, HH:mm" : "d MMM yyyy, HH:mm");
}

export function timeOnly(d: Date | string | null | undefined, tz?: string): string {
  const date = toDate(d);
  if (!date) return "";
  return format(inTz(date, tz), "HH:mm");
}

export function dayLabel(d: Date | string, tz?: string): string {
  const z = inTz(toDate(d)!, tz);
  if (isToday(z)) return "Today";
  if (isYesterday(z)) return "Yesterday";
  return format(z, "EEEE, d MMMM yyyy");
}

export function initials(name: string | null | undefined): string {
  if (!name) return "?";
  const parts = name.trim().split(/\s+/).slice(0, 2);
  return parts.map((p) => p[0]?.toUpperCase() ?? "").join("") || "?";
}
