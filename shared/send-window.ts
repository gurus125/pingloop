// Quiet hours and business days, evaluated in the account's time zone.
//   quietStart/quietEnd: minutes after local midnight; the window may wrap midnight (21:00 → 08:00).
//   businessDaysOnly: no sends on Saturday or Sunday (local).

export interface SendWindow {
  timezone: string;
  quietStart: number | null;
  quietEnd: number | null;
  businessDaysOnly: boolean;
}

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function fmt(tz: string) {
  let f = fmtCache.get(tz);
  if (!f) {
    try {
      f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", weekday: "short", hour: "2-digit", minute: "2-digit" });
    } catch {
      f = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", hourCycle: "h23", weekday: "short", hour: "2-digit", minute: "2-digit" });
    }
    fmtCache.set(tz, f);
  }
  return f;
}

export function localParts(date: Date, tz: string): { minutes: number; weekday: number } {
  const parts = fmt(tz).formatToParts(date);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "0";
  const wd = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(get("weekday"));
  return { minutes: Number(get("hour")) * 60 + Number(get("minute")), weekday: wd };
}

export function hasWindow(w: SendWindow): boolean {
  return w.businessDaysOnly || (w.quietStart != null && w.quietEnd != null && w.quietStart !== w.quietEnd);
}

export function isAllowed(date: Date, w: SendWindow): boolean {
  const { minutes, weekday } = localParts(date, w.timezone);
  if (w.businessDaysOnly && (weekday === 0 || weekday === 6)) return false;
  if (w.quietStart != null && w.quietEnd != null && w.quietStart !== w.quietEnd) {
    const inQuiet = w.quietStart < w.quietEnd ? minutes >= w.quietStart && minutes < w.quietEnd : minutes >= w.quietStart || minutes < w.quietEnd;
    if (inQuiet) return false;
  }
  return true;
}

/** Earliest instant ≥ date at which sending is allowed (minute precision, searched up to 8 days). */
export function nextAllowed(date: Date, w: SendWindow): Date {
  if (!hasWindow(w) || isAllowed(date, w)) return date;
  // Coarse 15-min steps, then refine to the exact minute.
  let t = date.getTime();
  const limit = t + 8 * 86400_000;
  while (t < limit && !isAllowed(new Date(t), w)) t += 15 * 60_000;
  let lo = Math.max(date.getTime(), t - 15 * 60_000);
  while (lo < t && !isAllowed(new Date(lo), w)) lo += 60_000;
  const d = new Date(Math.min(lo, t));
  d.setUTCSeconds(0, 0);
  return d;
}

export function minutesToHHMM(m: number | null): string {
  if (m == null) return "";
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

export function hhmmToMinutes(v: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(v.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const mm = Number(m[2]);
  return h < 24 && mm < 60 ? h * 60 + mm : null;
}
