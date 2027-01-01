// System email (password reset, verification). Separate from users' own channel config.
import nodemailer from "nodemailer";
import { env } from "./env";

let transport: ReturnType<typeof nodemailer.createTransport> | null = null;

export interface SystemMail {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

/** Last messages, for tests and local debugging when SMTP_URL is unset. */
export const outbox: SystemMail[] = [];

export async function sendSystemMail(mail: SystemMail): Promise<{ delivered: boolean }> {
  outbox.push(mail);
  if (outbox.length > 50) outbox.shift();
  const url = env.systemSmtpUrl;
  if (!url) {
    // No SMTP configured: make the link visible to the developer instead of silently dropping it.
    console.warn(`[mail] SMTP_URL not set — not sending "${mail.subject}" to ${mail.to}.\n${mail.text}\n`);
    return { delivered: false };
  }
  transport ??= nodemailer.createTransport(url);
  await transport.sendMail({ from: env.mailFrom, ...mail });
  return { delivered: true };
}

export function layout(title: string, body: string, cta?: { label: string; url: string }): string {
  return `<!doctype html><html><body style="margin:0;background:#f4f7f6;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif">
  <div style="max-width:480px;margin:32px auto;background:#fff;border-radius:16px;padding:28px;border:1px solid #e3e9e6">
    <div style="font-weight:700;font-size:18px;color:#0f8f66;margin-bottom:18px">PingLoop</div>
    <h1 style="font-size:20px;margin:0 0 12px;color:#17201e">${title}</h1>
    <div style="font-size:15px;line-height:1.55;color:#37433f">${body}</div>
    ${cta ? `<a href="${cta.url}" style="display:inline-block;margin-top:20px;background:#1a9d72;color:#fff;text-decoration:none;padding:12px 20px;border-radius:12px;font-weight:600">${cta.label}</a>
    <p style="font-size:12px;color:#7a8884;margin-top:20px;word-break:break-all">Or paste this link: ${cta.url}</p>` : ""}
  </div></body></html>`;
}
