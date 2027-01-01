// Pure, side-effect-free scheduling rules. Unit tested in tests/unit/schedule.test.ts.

export interface ScheduleState {
  status: string;
  attemptsMade: number;
  maxAttempts: number;
  intervalMinutes: number;
  deadline: Date | null;
}

export type TickDecision =
  | { type: "skip"; reason: string }
  | { type: "expire"; reason: "deadline" | "max_attempts" }
  | { type: "send"; attemptNo: number; kind: "initial" | "followup" };

/**
 * What should happen when a follow-up comes due at `now`.
 * Deadline is checked first: nothing is ever sent at or after the deadline.
 */
export function decideTick(s: ScheduleState, now: Date): TickDecision {
  if (s.status !== "active") return { type: "skip", reason: `status is ${s.status}` };
  if (s.deadline && now.getTime() >= s.deadline.getTime()) return { type: "expire", reason: "deadline" };
  if (s.attemptsMade >= s.maxAttempts) return { type: "expire", reason: "max_attempts" };
  const attemptNo = s.attemptsMade + 1;
  return { type: "send", attemptNo, kind: attemptNo === 1 ? "initial" : "followup" };
}

/**
 * When to wake up next after attempt `attemptNo` was sent at `sentAt`.
 * - More attempts left: sentAt + interval, clamped to the deadline (the deadline
 *   wake-up then expires the loop).
 * - Final attempt: wait one more interval (or until the deadline if sooner) for a
 *   reply, then the wake-up expires the loop with reason "max_attempts".
 */
export function nextRunAfterAttempt(
  s: Pick<ScheduleState, "maxAttempts" | "intervalMinutes" | "deadline">,
  attemptNo: number,
  sentAt: Date,
): Date {
  const candidate = new Date(sentAt.getTime() + s.intervalMinutes * 60_000);
  if (s.deadline && candidate.getTime() > s.deadline.getTime()) return new Date(s.deadline.getTime());
  return candidate;
}

/** Projected send times for the remaining attempts (for the UI timeline). */
export function projectSchedule(
  s: Pick<ScheduleState, "maxAttempts" | "intervalMinutes" | "deadline" | "attemptsMade">,
  nextRunAt: Date | null,
  limit = 10,
): Date[] {
  if (!nextRunAt) return [];
  const out: Date[] = [];
  let t = nextRunAt.getTime();
  for (let n = s.attemptsMade + 1; n <= s.maxAttempts && out.length < limit; n++) {
    if (s.deadline && t >= s.deadline.getTime()) break;
    out.push(new Date(t));
    t += s.intervalMinutes * 60_000;
  }
  return out;
}

/** Message body for a given attempt. */
export function bodyForAttempt(initial: string, followup: string | null, attemptNo: number): string {
  if (attemptNo <= 1) return initial;
  return followup && followup.trim() ? followup : initial;
}

/** Exponential backoff for transient provider failures: 30s, 60s, 120s ... capped at 15 min. */
export function retryDelayMs(retryCount: number): number {
  return Math.min(15 * 60_000, 30_000 * 2 ** Math.max(0, retryCount));
}

export const MAX_SEND_RETRIES = 3;
export const MAX_CONSECUTIVE_FAILED_ATTEMPTS = 3;

export function humanInterval(minutes: number): string {
  if (minutes % 10080 === 0) {
    const w = minutes / 10080;
    return w === 1 ? "every week" : `every ${w} weeks`;
  }
  if (minutes % 1440 === 0) {
    const d = minutes / 1440;
    return d === 1 ? "every day" : `every ${d} days`;
  }
  if (minutes % 60 === 0) {
    const h = minutes / 60;
    return h === 1 ? "every hour" : `every ${h} hours`;
  }
  return minutes === 1 ? "every minute" : `every ${minutes} minutes`;
}
