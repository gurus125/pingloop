import { describe, it, expect } from "vitest";
import { negotiateLocale, isLocale } from "@/i18n/config";
import { createTranslator, tEn } from "@/i18n/translate";
import { en } from "@/i18n/messages/en";
import { hi } from "@/i18n/messages/hi";
import { followupStatusLabel, messageStatusLabel } from "@/components/app/status-labels";

function leaves(o: object, prefix = ""): Array<[string, string]> {
  return Object.entries(o).flatMap(([k, v]) => (typeof v === "string" ? [[prefix + k, v] as [string, string]] : leaves(v as object, `${prefix}${k}.`)));
}

describe("i18n", () => {
  it("negotiates the language from Accept-Language", () => {
    expect(negotiateLocale("hi-IN,hi;q=0.9,en-US;q=0.8")).toBe("hi");
    expect(negotiateLocale("en-GB,en;q=0.9,hi;q=0.5")).toBe("en");
    expect(negotiateLocale("fr-FR,fr;q=0.9,hi;q=0.7,en;q=0.6")).toBe("hi");
    expect(negotiateLocale("mr-IN;q=1, en;q=0")).toBe("en"); // q=0 means "not acceptable" → default
    expect(negotiateLocale("")).toBe("en");
    expect(negotiateLocale(null)).toBe("en");
    expect(isLocale("hi")).toBe(true);
    expect(isLocale("fr")).toBe(false);
  });

  it("interpolates variables and applies each language's plural rules", () => {
    const e = createTranslator(en, "en");
    const h = createTranslator(hi, "hi");
    expect(e.tp("dashboard.running", 1)).toBe("1 loop running for you");
    expect(e.tp("dashboard.running", 3)).toBe("3 loops running for you");
    expect(e.tp("dashboard.running", 0)).toBe("0 loops running for you");
    // Hindi (CLDR): 0 and 1 take the "one" form.
    expect(h.tp("dashboard.running", 0)).toBe("आपके लिए 0 लूप चल रहा है");
    expect(h.tp("dashboard.running", 1)).toBe("आपके लिए 1 लूप चल रहा है");
    expect(h.tp("dashboard.running", 5)).toBe("आपके लिए 5 लूप चल रहे हैं");
    expect(e.t("dashboard.mockMode", { channels: "WhatsApp & Email" })).toBe("WhatsApp & Email in mock mode.");
    expect(e.t("loops.deletedAgo", {})).toBe("Deleted {when}"); // a missing variable stays visible, never "undefined"
  });

  it("the Hindi dictionary has every key, none empty, and the same placeholders as English", () => {
    const enLeaves = leaves(en);
    const hiMap = new Map(leaves(hi));
    expect(hiMap.size).toBe(enLeaves.length);
    for (const [key, enText] of enLeaves) {
      const hiText = hiMap.get(key);
      expect(hiText, key).toBeTruthy();
      const vars = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
      expect(vars(hiText!), key).toEqual(vars(enText));
    }
    // Most strings are actually translated (product names and the DONE keyword may stay).
    const devanagari = [...hiMap.values()].filter((s) => /[\u0900-\u097F]/.test(s)).length;
    expect(devanagari / hiMap.size).toBeGreaterThan(0.9);
  });

  it("status labels are translated and default to English", () => {
    const h = createTranslator(hi, "hi");
    expect(followupStatusLabel("active", null, 0)).toBe("Scheduled");
    expect(followupStatusLabel("completed", "replied", 2, h.t)).toBe("जवाब मिला");
    expect(messageStatusLabel("read", "email", false)).toBe("Opened");
    expect(messageStatusLabel("read", "whatsapp", false, h.t)).toBe("पढ़ लिया");
    expect(messageStatusLabel("sent", "whatsapp", true, h.t)).toBe("सिम्युलेटेड — भेजा नहीं गया");
    expect(tEn("nav.home")).toBe("Home");
  });
});
