import pino from "pino";

/**
 * Structured JSON logger shared by the API and the worker.
 * Secrets are redacted wherever they may appear (headers, bodies, integration configs).
 * LOG_LEVEL=debug|info|warn|error (default info). LOG_PRETTY is intentionally not supported in
 * production images — pipe through `pino-pretty` locally if you want colours.
 */
export const REDACT_PATHS = [
  "req.headers.authorization",
  "req.headers.cookie",
  'req.headers["x-hub-signature-256"]',
  'req.headers["svix-signature"]',
  'res.headers["set-cookie"]',
  "*.password",
  "*.newPassword",
  "*.currentPassword",
  "*.token",
  "*.accessToken",
  "*.appSecret",
  "*.smtpPassword",
  "*.resendApiKey",
  "*.secret",
];

export const logger = pino({
  level: process.env.LOG_LEVEL ?? (process.env.NODE_ENV === "test" ? "silent" : "info"),
  base: { service: process.env.SERVICE_NAME ?? "pingloop" },
  redact: { paths: REDACT_PATHS, censor: "[redacted]" },
  timestamp: pino.stdTimeFunctions.isoTime,
});

export function child(component: string) {
  return logger.child({ component });
}
