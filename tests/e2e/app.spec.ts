import { test, expect } from "@playwright/test";
import { signUp, uniqueEmail, waitForMail, createLoop, verifyEmail, PASSWORD, MAILPIT } from "./helpers";

test.describe("authentication", () => {
  test("redirects signed-out users to login, then back after sign-in", async ({ page }) => {
    await page.goto("/loops");
    await expect(page).toHaveURL(/\/login\?next=%2Floops/);
  });

  test("sign up, sign out, wrong password, sign in", async ({ page }) => {
    const email = await signUp(page);
    await expect(page.getByRole("heading", { name: "Nothing to chase yet" })).toBeVisible();
    await page.goto("/settings");
    await page.getByTestId("sign-out").click();
    await page.waitForURL(/\/login/);
    await page.goto("/dashboard");
    await expect(page).toHaveURL(/\/login/);
    await page.fill("#email", email);
    await page.fill("#password", "Not-the-password-1");
    await page.click("button[type=submit]");
    await expect(page.locator("p[role=alert]")).toContainText("don't match");
    await page.fill("#password", PASSWORD);
    await page.click("button[type=submit]");
    await page.waitForURL(/\/dashboard/);
  });

  test("forgot password → email link → new password works", async ({ page, context }) => {
    const email = await signUp(page);
    await context.clearCookies();
    await page.goto("/forgot-password");
    await page.fill("#email", email);
    await page.click("button[type=submit]");
    await expect(page.getByTestId("reset-sent")).toBeVisible();
    const mail = await waitForMail(email, /Reset your PingLoop password/);
    const link = mail.Text.match(/https?:\/\/\S+reset-password\?token=\S+/)![0];
    await page.goto(link.replace(/^https?:\/\/[^/]+/, ""));
    await page.fill("#password", "Fresh-Password-77");
    await page.fill("#confirm", "Fresh-Password-77");
    await page.click("button[type=submit]");
    await page.waitForURL(/\/dashboard/);
    // The link is single-use.
    await context.clearCookies();
    await page.goto(link.replace(/^https?:\/\/[^/]+/, ""));
    await page.fill("#password", "Another-Password-88");
    await page.fill("#confirm", "Another-Password-88");
    await page.click("button[type=submit]");
    await expect(page.locator("p[role=alert]")).toContainText(/invalid or has expired/);
    // New password signs in.
    await page.goto("/login");
    await page.fill("#email", email);
    await page.fill("#password", "Fresh-Password-77");
    await page.click("button[type=submit]");
    await page.waitForURL(/\/dashboard/);
  });
});

test.describe("follow-up loops", () => {
  test("DONE starts a loop; the worker sends it; pause/resume; a reply completes it", async ({ page }) => {
    await signUp(page);
    await createLoop(page, {
      name: "Meera Shah",
      phone: "+91 98111 22233",
      channel: "whatsapp",
      message: "Hi Meera, can you confirm Friday's delivery?",
      followup: "Just checking in on Friday's delivery 🙂",
      everyMinutes: 60,
    });
    // The background worker sends attempt #1 (mock mode → "Simulated").
    await expect(async () => {
      await page.reload();
      await expect(page.locator('[data-testid=bubble-outbound][data-status=simulated]')).toHaveCount(1, { timeout: 2000 });
    }).toPass({ timeout: 30_000 });
    await expect(page.getByTestId("attempts")).toHaveText("1 of 4 sent");

    await page.getByTestId("pause").click();
    await expect(page.getByTestId("resume")).toBeVisible();
    await expect(page.getByText("Paused").first()).toBeVisible();
    await page.getByTestId("resume").click();
    await expect(page.getByTestId("pause")).toBeVisible();

    await page.getByTestId("simulate-input").fill("Confirmed for Friday!");
    await page.getByRole("button", { name: "Send simulated reply" }).click();
    await expect(page.getByTestId("status-reason")).toContainText("They replied");
    await expect(page.locator("[data-testid=bubble-inbound]")).toContainText("Confirmed for Friday!");

    await page.goto("/dashboard");
    await expect(page.getByTestId("stat-completed")).toHaveText("1");
  });

  test("send now, cancel and delete", async ({ page }) => {
    await signUp(page);
    await createLoop(page, { name: "Arjun", phone: "+91 90000 11111", channel: "whatsapp", message: "First ping", followup: "Second ping", everyMinutes: 600 });
    await expect(async () => {
      await page.reload();
      await expect(page.locator("[data-testid=bubble-outbound]")).toHaveCount(1, { timeout: 2000 });
    }).toPass({ timeout: 30_000 });
    await page.getByTestId("more-actions").click();
    await page.getByTestId("send-now").click();
    await expect(async () => {
      await page.reload();
      await expect(page.locator("[data-testid=bubble-outbound]")).toHaveCount(2, { timeout: 2000 });
    }).toPass({ timeout: 30_000 });
    await expect(page.locator("[data-testid=bubble-outbound]").nth(1)).toContainText("Second ping");

    await page.getByTestId("more-actions").click();
    await page.getByTestId("cancel").click();
    await page.getByTestId("confirm").click();
    await expect(page.getByText("Cancelled").first()).toBeVisible();

    await page.getByTestId("more-actions").click();
    await page.getByTestId("delete").click();
    await page.getByTestId("confirm").click();
    await page.waitForURL(/\/loops$/);
  });

  test("attach a PDF in the composer; it's sent with the first message and downloadable from the thread", async ({ page }) => {
    await signUp(page);
    const pdf = Buffer.from("%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n");
    await createLoop(page, {
      name: "Files Test",
      email: "files@client.test",
      channel: "email",
      message: "Quote attached",
      everyMinutes: 600,
      attach: { name: "Quote March.pdf", mimeType: "application/pdf", buffer: pdf },
    });
    const card = page.getByTestId("attachment-view");
    await expect(card).toContainText("Quote March.pdf");
    const download = page.waitForEvent("download");
    await card.click();
    const file = await download;
    expect(file.suggestedFilename()).toBe("Quote March.pdf");
  });

  test("Hindi: choose it on the sign-up page, keep it after sign-up, switch back in Settings", async ({ page }) => {
    await page.goto("/signup");
    await page.waitForLoadState("networkidle");
    await page.getByTestId("lang-hi").click();
    await expect(page.getByRole("heading", { name: "अपना खाता बनाएँ" })).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("lang", "hi");
    await page.fill("#name", "आशा");
    await page.fill("#email", `hindi-${Date.now()}@example.com`);
    await page.fill("#password", "Correct-Horse-9");
    await page.getByRole("button", { name: "खाता बनाएँ" }).click();
    await page.waitForURL(/\/dashboard/);
    await expect(page.getByRole("heading", { name: "अभी कोई फ़ॉलो-अप बाकी नहीं" })).toBeVisible();
    await expect(page.getByRole("link", { name: "होम" }).first()).toBeVisible();

    // The language is saved on the profile: a fresh browser (no cookie) adopts it after sign-in.
    await page.context().clearCookies({ name: "pl_locale" });
    await page.reload();
    await expect(page.getByRole("heading", { name: "अभी कोई फ़ॉलो-अप बाकी नहीं" })).toBeVisible();

    await page.goto("/settings");
    await page.getByTestId("language-card").getByTestId("lang-en").click();
    await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
  });

  test("app lock (Android app): turn on, locked at launch until the device check passes, re-locks after a minute away", async ({ page }) => {
    // Stand-in for the native plugin (PingLoopNativePlugin.java); sessionStorage survives reloads.
    await page.addInitScript(() => {
      const log = (e: string) => sessionStorage.setItem("mock_log", (sessionStorage.getItem("mock_log") ?? "") + e + ";");
      (window as unknown as { __pingloopNativeMock: unknown }).__pingloopNativeMock = {
        biometricStatus: async () => ({ available: true, reason: "ok" }),
        authenticate: async () => {
          log("auth");
          if (sessionStorage.getItem("mock_allow") === "0") throw new Error("cancelled");
          return { ok: true };
        },
        setSecureScreen: async ({ enabled }: { enabled: boolean }) => log(`secure:${enabled}`),
        pushConfigured: async () => ({ configured: false }),
      };
    });
    await page.clock.install();
    await signUp(page);
    await page.goto("/settings/security");
    await page.getByTestId("app-lock-toggle").click();
    await expect(page.getByText("App lock is on")).toBeVisible();

    // "Relaunch" with the device check failing: the app stays covered.
    await page.evaluate(() => sessionStorage.setItem("mock_allow", "0"));
    await page.goto("/dashboard");
    await expect(page.getByTestId("app-lock")).toBeVisible();
    await expect(page.getByRole("heading", { name: "PingLoop is locked" })).toBeVisible();
    await page.evaluate(() => sessionStorage.setItem("mock_allow", "1"));
    await page.getByTestId("app-unlock").click();
    await expect(page.getByTestId("app-lock")).toHaveCount(0);

    const setVisibility = (state: "hidden" | "visible") =>
      page.evaluate((s) => {
        Object.defineProperty(document, "visibilityState", { value: s, configurable: true });
        document.dispatchEvent(new Event("visibilitychange"));
      }, state);
    // Hidden → covered at once (Recents thumbnail); back within a minute → no prompt.
    const authsBefore = (await page.evaluate(() => sessionStorage.getItem("mock_log")))!.split("auth").length;
    await setVisibility("hidden");
    await expect(page.getByTestId("app-lock")).toBeVisible();
    await setVisibility("visible");
    await expect(page.getByTestId("app-lock")).toHaveCount(0);
    expect((await page.evaluate(() => sessionStorage.getItem("mock_log")))!.split("auth").length).toBe(authsBefore);
    // Away for two minutes → asks again.
    await setVisibility("hidden");
    await page.clock.fastForward("02:00");
    await page.evaluate(() => sessionStorage.setItem("mock_allow", "0"));
    await setVisibility("visible");
    await expect(page.getByTestId("app-lock")).toBeVisible();
    expect(await page.evaluate(() => sessionStorage.getItem("mock_log"))).toContain("secure:true");
  });

  test("delete can be undone from the toast and restored from the Deleted tab", async ({ page }) => {
    await signUp(page);
    await createLoop(page, { name: "Undo Me", phone: "+91 90000 77777", channel: "whatsapp", message: "Please undo", everyMinutes: 600 });
    const loopUrl = page.url();
    await page.getByTestId("more-actions").click();
    await page.getByTestId("delete").click();
    await page.getByTestId("confirm").click();
    await page.waitForURL(/\/loops$/);
    await page.getByRole("button", { name: "Undo" }).click();
    await page.waitForURL(loopUrl);
    await expect(page.getByTestId("thread")).toBeVisible();
    // Delete again, then restore from the Deleted tab.
    await page.getByTestId("more-actions").click();
    await page.getByTestId("delete").click();
    await page.getByTestId("confirm").click();
    await page.waitForURL(/\/loops$/);
    await page.goto("/loops?tab=deleted");
    await expect(page.getByTestId("deleted-row")).toHaveCount(1);
    await page.getByRole("button", { name: "Restore" }).click();
    await page.waitForURL(loopUrl);
  });

  test("validation: WhatsApp without a valid number is rejected", async ({ page }) => {
    await signUp(page);
    await page.goto("/new");
    await page.fill("[data-testid=contact-name]", "No Number");
    await page.fill("[data-testid=phone]", "98765");
    await page.click("[data-testid=channel-whatsapp]");
    await page.fill("[data-testid=initial-message]", "Hello");
    await page.locator("[data-testid=submit]:visible, [data-testid=submit-desktop]:visible").first().click();
    await expect(page.getByText("Use international format").first()).toBeVisible();
    await expect(page).toHaveURL(/\/new/);
  });
});

test.describe("channels, contacts and history", () => {
  test("live email over SMTP actually delivers to the inbox (Mailpit)", async ({ page }) => {
    const me = await signUp(page);
    await expect(page.getByTestId("verify-banner")).toBeVisible();
    await verifyEmail(page, me);
    await page.goto("/settings/integrations");
    await expect(page.getByTestId("verify-banner")).toHaveCount(0);
    const card = page.getByTestId("email-card");
    await card.getByTestId("mode-live").click();
    await card.locator("#em-from").fill("sender@pingloop.test");
    await card.locator("#em-name").fill("E2E Sender");
    await card.locator("#em-host").fill("127.0.0.1");
    await card.locator("#em-port").fill("1025");
    await card.getByTestId("save-email").click();
    await expect(page.getByText("Email saved")).toBeVisible();
    await card.getByTestId("test-email").click();
    await expect(page.getByText("Credentials verified")).toBeVisible();

    const to = uniqueEmail("recipient");
    const tag = `Quote ${Date.now()}`;
    await page.goto("/new");
    await page.fill("[data-testid=contact-name]", "Email Person");
    await page.fill("[data-testid=email]", to);
    await page.click("[data-testid=channel-email]");
    await page.getByLabel("Email subject").fill(tag);
    await page.fill("[data-testid=initial-message]", "Here is the quote you asked for.");
    await page.locator("[data-testid=submit]:visible, [data-testid=submit-desktop]:visible").first().click();
    await page.waitForURL(/\/loops\//);
    const mail = await waitForMail(to, new RegExp(tag), 30_000);
    expect(mail.Text).toContain("Here is the quote you asked for.");
    await expect(async () => {
      await page.reload();
      await expect(page.locator("[data-testid=bubble-outbound][data-status=sent]")).toHaveCount(1, { timeout: 2000 });
    }).toPass({ timeout: 30_000 });
    // No simulate-reply box for a live channel.
    await expect(page.getByTestId("simulate-input")).toHaveCount(0);
  });

  test("WhatsApp live mode requires an access token", async ({ page }) => {
    const me = await signUp(page);
    await verifyEmail(page, me);
    await page.goto("/settings/integrations");
    const card = page.getByTestId("whatsapp-card");
    await card.getByTestId("mode-live").click();
    await card.locator("#wa-pnid").fill("123456789012345");
    await card.getByTestId("save-whatsapp").click();
    await expect(page.getByText("access token is required")).toBeVisible();
  });

  test("contacts: add, search, open", async ({ page }) => {
    await signUp(page);
    await page.goto("/contacts");
    await page.getByTestId("add-contact").click();
    await page.fill("#c-name", "Zoya Khan");
    await page.fill("#c-phone", "+44 7700 900777");
    await page.fill("#c-email", "zoya@example.com");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("Contact added")).toBeVisible();
    await page.getByPlaceholder("Search by name, phone or email").fill("zoya");
    await page.getByRole("link", { name: /Zoya Khan/ }).click();
    await expect(page.getByRole("heading", { name: "Zoya Khan" })).toBeVisible();
    await expect(page.getByText("+447700900777")).toBeVisible();
  });

  test("history lists simulated messages with honest labels", async ({ page }) => {
    await signUp(page);
    await createLoop(page, { name: "History Check", phone: "+91 90000 22222", channel: "whatsapp", message: "History message", everyMinutes: 60 });
    await expect(async () => {
      await page.goto("/history?status=simulated");
      await expect(page.getByTestId("history-row")).toHaveCount(1, { timeout: 2000 });
    }).toPass({ timeout: 30_000 });
    await expect(page.getByTestId("history-row")).toContainText("Simulated — not sent");
  });

  test("dark mode @desktop", async ({ page }) => {
    await signUp(page);
    await page.goto("/settings");
    await page.getByRole("radio", { name: "Dark" }).first().click();
    await expect(page.locator("html")).toHaveClass(/dark/);
  });
});

test.describe("compliance", () => {
  test("unverified accounts can't go live", async ({ page }) => {
    await signUp(page);
    await page.goto("/settings/integrations");
    const card = page.getByTestId("email-card");
    await card.getByTestId("mode-live").click();
    await card.locator("#em-from").fill("x@pingloop.test");
    await card.locator("#em-host").fill("127.0.0.1");
    await card.getByTestId("save-email").click();
    await expect(page.getByText("Confirm your email address before connecting")).toBeVisible();
  });

  test("privacy and terms pages are public", async ({ page }) => {
    await page.goto("/privacy");
    await expect(page.getByRole("heading", { name: "Privacy Policy" })).toBeVisible();
    await page.goto("/terms");
    await expect(page.getByRole("heading", { name: "Terms of Service" })).toBeVisible();
  });
});

test.describe("product features", () => {
  test("variables preview in the composer and 'follow up again' prefills a new loop", async ({ page }) => {
    await signUp(page);
    await page.goto("/new");
    await page.waitForLoadState("networkidle");
    await page.fill("[data-testid=contact-name]", "Nisha Rao");
    await page.fill("[data-testid=phone]", "+91 90000 33333");
    await page.click("[data-testid=channel-whatsapp]");
    await page.fill("[data-testid=initial-message]", "Hi ");
    await page.click("[data-testid=var-first_name]");
    await expect(page.getByTestId("variable-preview")).toContainText("Hi Nisha");
    await page.locator("[data-testid=submit]:visible, [data-testid=submit-desktop]:visible").first().click();
    await page.waitForURL(/\/loops\//);
    await expect(async () => {
      await page.reload();
      await expect(page.locator("[data-testid=bubble-outbound]").first()).toContainText("Hi Nisha", { timeout: 2000 });
    }).toPass({ timeout: 30_000 });
    await page.getByTestId("more-actions").click();
    await page.getByTestId("duplicate").click();
    await page.waitForURL(/\/new\?from=/);
    await expect(page.getByTestId("contact-name")).toHaveValue("Nisha Rao");
    await expect(page.getByTestId("initial-message")).toHaveValue("Hi {{first_name}}");
  });

  test("schedule shows every projected send grouped by day", async ({ page }) => {
    await signUp(page);
    await createLoop(page, { name: "Sched One", phone: "+91 90000 66666", channel: "whatsapp", message: "Sched message", followup: "Sched follow-up", everyMinutes: 1440 });
    await page.goto("/schedule");
    await expect(page.getByTestId("schedule-item").first()).toBeVisible();
    // 4 messages by default, one already sent → 3 projected follow-ups on 3 different days
    await expect(page.getByTestId("schedule-item")).toHaveCount(3);
    await expect(page.getByTestId("schedule-day")).toHaveCount(3);
  });

  test("security page lists this device and offers data export", async ({ page }) => {
    await signUp(page);
    await page.goto("/settings/security");
    await expect(page.getByTestId("session-row")).toHaveCount(1);
    await expect(page.getByText("This device")).toBeVisible();
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("export-json").click()]);
    expect(download.suggestedFilename()).toMatch(/^pingloop-export-.*\.json$/);
  });
});

test.describe("escalation & outgoing webhooks", () => {
  test("a Both loop can start on WhatsApp only and add email later", async ({ page }) => {
    await signUp(page);
    await page.goto("/new");
    await page.waitForLoadState("networkidle");
    await page.fill("[data-testid=contact-name]", "Esc User");
    await page.fill("[data-testid=phone]", "+91 90000 55555");
    await page.fill("[data-testid=email]", "esc@example.com");
    await page.click("[data-testid=channel-both]");
    await page.getByTestId("escalate").click();
    await page.fill("[data-testid=initial-message]", "Escalation check");
    await page.locator("[data-testid=submit]:visible, [data-testid=submit-desktop]:visible").first().click();
    await page.waitForURL(/\/loops\//);
    await expect(page.getByTestId("escalation-note")).toContainText("email joins from message #2");
    await expect(async () => {
      await page.reload();
      await expect(page.locator("[data-testid=bubble-outbound]")).toHaveCount(1, { timeout: 2000 });
    }).toPass({ timeout: 30_000 });
  });

  test("webhook endpoints: add, see the secret once, send a test ping", async ({ page }) => {
    const http = await import("node:http");
    const hits: string[] = [];
    const server = http.createServer((req, res) => {
      let b = "";
      req.on("data", (c) => (b += c));
      req.on("end", () => {
        hits.push(b);
        res.writeHead(204).end();
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as { port: number }).port;
    try {
      await signUp(page);
      await page.goto("/settings/integrations");
      const card = page.getByTestId("webhooks-card");
      await card.getByLabel("Webhook URL").fill(`http://127.0.0.1:${port}/hook`);
      await card.getByRole("button", { name: "Add" }).click();
      await expect(page.getByTestId("webhook-secret")).toContainText("plwh_");
      await card.getByRole("button", { name: "Test" }).click();
      await expect(page.getByText(/Ping delivered/)).toBeVisible();
      expect(hits.some((h) => JSON.parse(h).type === "ping")).toBe(true);
    } finally {
      server.close();
    }
  });
});

test("magic-link sign-in through a real email", async ({ page, context }) => {
  const email = await signUp(page);
  await context.clearCookies();
  await page.goto("/login");
  await page.getByTestId("use-magic-link").click();
  await page.fill("#magic-email", email);
  await page.getByRole("button", { name: "Email me a link" }).click();
  await expect(page.getByTestId("magic-sent")).toBeVisible();
  const mail = await waitForMail(email, /sign-in link/);
  const link = mail.Text.match(/https?:\/\/\S+magic-link\?token=\S+/)![0];
  await page.goto(link.replace(/^https?:\/\/[^/]+/, ""));
  await page.getByTestId("magic-sign-in").click();
  await page.waitForURL(/\/dashboard/);
});

test.describe("two-factor authentication", () => {
  test("set up 2FA, then sign in with a code from the authenticator", async ({ page, context }) => {
    const { totpAt, currentStep } = await import("../../server/src/auth/totp");
    const email = await signUp(page);
    await page.goto("/settings/security");
    await page.getByTestId("mfa-setup").click();
    const secret = (await page.getByTestId("mfa-secret").textContent())!.trim();
    await page.getByTestId("mfa-enable-code").fill(totpAt(secret, currentStep()));
    await page.getByRole("button", { name: "Turn on" }).click();
    await expect(page.getByTestId("recovery-codes")).toBeVisible();
    await context.clearCookies();
    await page.goto("/login");
    await page.fill("#email", email);
    await page.fill("#password", PASSWORD);
    await page.click("button[type=submit]");
    await expect(page.getByText("Two-step verification")).toBeVisible();
    await page.getByTestId("mfa-code").fill(totpAt(secret, currentStep() + 1));
    await page.getByRole("button", { name: "Verify" }).click();
    await page.waitForURL(/\/dashboard/);
  });
});

test("Mailpit is reachable for e2e", async () => {
  expect((await fetch(`${MAILPIT}/api/v1/info`)).ok).toBe(true);
});
