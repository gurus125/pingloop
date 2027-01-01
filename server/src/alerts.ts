import { child } from "./logger";

const log = child("alerts");
const lastSent = new Map<string, number>();

/**
 * Optional operator alerts for unexpected errors (OPS-04). Set ERROR_WEBHOOK_URL to a
 * Slack-compatible incoming webhook (Slack, Discord /slack, Mattermost, Google Chat…).
 * The same error signature alerts at most once per 10 minutes.
 */
export function alertError(source: string, err: unknown, context: Record<string, unknown> = {}) {
  const url = process.env.ERROR_WEBHOOK_URL;
  if (!url) return;
  const message = err instanceof Error ? err.message : String(err);
  const sig = `${source}:${message.slice(0, 120)}`;
  const now = Date.now();
  if ((lastSent.get(sig) ?? 0) > now - 10 * 60_000) return;
  lastSent.set(sig, now);
  const text = `:rotating_light: PingLoop ${source} error: ${message}\n${Object.entries(context).map(([k, v]) => `• ${k}: ${String(v).slice(0, 200)}`).join("\n")}`;
  fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }), signal: AbortSignal.timeout(5000) }).catch((e) =>
    log.warn({ err: (e as Error).message }, "error webhook failed"),
  );
}
