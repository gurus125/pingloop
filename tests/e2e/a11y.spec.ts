import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { signUp, createLoop } from "./helpers";

// Automated WCAG checks (axe-core). Fails on serious/critical violations.
async function violations(page: import("@playwright/test").Page, name: string): Promise<string[]> {
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  return results.violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => `${name}: ${v.id} (${v.impact}) → ${v.nodes.slice(0, 10).map((n) => n.target.join(" ")).join(" | ")}`);
}

test("public pages have no serious accessibility violations", async ({ page }) => {
  const all: string[] = [];
  for (const path of ["/", "/login", "/signup", "/forgot-password", "/privacy"]) {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    all.push(...(await violations(page, path)));
  }
  expect(all).toEqual([]);
});

test("app screens have no serious accessibility violations", async ({ page }) => {
  await signUp(page);
  await createLoop(page, { name: "Axe Check", phone: "+91 90000 44444", channel: "whatsapp", message: "Accessibility check", everyMinutes: 60 });
  const loopUrl = page.url();
  const all: string[] = [];
  for (const path of ["/dashboard", "/new", "/loops", loopUrl.replace(/^https?:\/\/[^/]+/, ""), "/contacts", "/history", "/settings", "/settings/integrations", "/settings/security", "/settings/do-not-contact", "/schedule"]) {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    all.push(...(await violations(page, path)));
  }
  expect(all).toEqual([]);
});
