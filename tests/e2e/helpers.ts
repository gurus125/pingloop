import { expect, type Page } from "@playwright/test";

export const MAILPIT = process.env.MAILPIT_URL ?? "http://127.0.0.1:8025";
export const PASSWORD = "E2e-Password-42";

export function uniqueEmail(tag = "e2e") {
  return `${tag}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@example.com`;
}

export async function signUp(page: Page, email = uniqueEmail(), name = "E2E Tester") {
  await page.goto("/signup");
  await page.waitForLoadState("networkidle");
  await page.fill("#name", name);
  await page.fill("#email", email);
  await page.fill("#password", PASSWORD);
  await page.click("button[type=submit]");
  await page.waitForURL(/\/dashboard/);
  return email;
}

/** Poll Mailpit for the newest message to `to` whose subject matches. */
export async function waitForMail(to: string, subject: RegExp, timeoutMs = 15_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const res = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`);
    const json = (await res.json()) as { messages: Array<{ ID: string; Subject: string }> };
    const m = json.messages.find((x) => subject.test(x.Subject));
    if (m) {
      const full = (await (await fetch(`${MAILPIT}/api/v1/message/${m.ID}`)).json()) as { Text: string; Subject: string; ID: string };
      return full;
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`No mail to ${to} matching ${subject}`);
}

export async function createLoop(
  page: Page,
  opts: {
    name: string;
    phone?: string;
    email?: string;
    channel: "whatsapp" | "email" | "both";
    message: string;
    followup?: string;
    everyMinutes?: number;
    attach?: { name: string; mimeType: string; buffer: Buffer };
  },
) {
  await page.goto("/new");
  await page.waitForLoadState("networkidle");
  await page.fill("[data-testid=contact-name]", opts.name);
  if (opts.phone) await page.fill("[data-testid=phone]", opts.phone);
  if (opts.email) await page.fill("[data-testid=email]", opts.email);
  await page.click(`[data-testid=channel-${opts.channel}]`);
  await page.fill("[data-testid=initial-message]", opts.message);
  if (opts.followup) await page.fill("[data-testid=followup-message]", opts.followup);
  if (opts.attach) {
    await page.getByTestId("attachment-input").setInputFiles(opts.attach);
    await expect(page.getByTestId("attachment-chip")).toContainText(opts.attach.name.replace(/\.[^.]+$/, ""));
  }
  if (opts.everyMinutes) {
    await page.locator("[data-testid=cadence-custom]").scrollIntoViewIfNeeded();
    await page.click("[data-testid=cadence-custom]");
    await page.fill("[data-testid=custom-interval]", String(opts.everyMinutes));
  }
  const submit = page.locator("[data-testid=submit]:visible, [data-testid=submit-desktop]:visible").first();
  await submit.click();
  await page.waitForURL(/\/loops\/[0-9a-f-]{36}/);
  await expect(page.getByTestId("thread")).toBeVisible();
}

/** Confirm the account's email through the real verification email in Mailpit. */
export async function verifyEmail(page: Page, email: string) {
  const mail = await waitForMail(email, /Confirm your email/);
  const link = mail.Text.match(/https?:\/\/\S+verify-email\?token=\S+/)![0];
  await page.goto(link.replace(/^https?:\/\/[^/]+/, ""));
  await page.getByRole("button", { name: "Confirm email" }).click();
  await expect(page.getByText("Thanks — your email is confirmed.")).toBeVisible();
}
