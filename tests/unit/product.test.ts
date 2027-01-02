import { describe, it, expect } from "vitest";
import { renderVariables, hasUnknownVariables } from "@shared/template";
import { isAllowed, nextAllowed, hhmmToMinutes, minutesToHHMM, type SendWindow } from "@shared/send-window";

describe("message variables", () => {
  it("renders name variables and leaves unknown ones visible", () => {
    expect(renderVariables("Hi {{first_name}}, re {{ name }} ({{last_name}})", { name: "Rahul Kapoor" })).toBe("Hi Rahul, re Rahul Kapoor (Kapoor)");
    expect(renderVariables("Hi {{FIRST_NAME}}", { name: "Asha" })).toBe("Hi Asha");
    expect(renderVariables("Hi {{company}}", { name: "Asha" })).toBe("Hi {{company}}");
    expect(hasUnknownVariables("{{first_name}} {{compnay}}")).toEqual(["compnay"]);
  });
});

describe("send window", () => {
  const w = (o: Partial<SendWindow>): SendWindow => ({ timezone: "UTC", quietStart: null, quietEnd: null, businessDaysOnly: false, ...o });

  it("handles quiet hours that wrap midnight", () => {
    const night = w({ quietStart: 21 * 60, quietEnd: 8 * 60 });
    expect(isAllowed(new Date("2027-01-06T22:30:00Z"), night)).toBe(false);
    expect(isAllowed(new Date("2027-01-06T07:59:00Z"), night)).toBe(false);
    expect(isAllowed(new Date("2027-01-06T08:00:00Z"), night)).toBe(true);
    expect(nextAllowed(new Date("2027-01-06T22:30:00Z"), night).toISOString()).toBe("2027-01-07T08:00:00.000Z");
  });

  it("evaluates quiet hours in the account's time zone", () => {
    // 02:00 UTC = 07:30 in Kolkata (still quiet until 08:00 local = 02:30 UTC)
    const kol = w({ timezone: "Asia/Kolkata", quietStart: 22 * 60, quietEnd: 8 * 60 });
    expect(isAllowed(new Date("2027-01-06T02:00:00Z"), kol)).toBe(false);
    expect(nextAllowed(new Date("2027-01-06T02:00:00Z"), kol).toISOString()).toBe("2027-01-06T02:30:00.000Z");
  });

  it("skips weekends for business-days-only", () => {
    const biz = w({ businessDaysOnly: true });
    // 2027-01-09 is a Saturday
    expect(isAllowed(new Date("2027-01-09T10:00:00Z"), biz)).toBe(false);
    expect(nextAllowed(new Date("2027-01-09T10:00:00Z"), biz).toISOString()).toBe("2027-01-11T00:00:00.000Z");
    const bizQuiet = w({ businessDaysOnly: true, quietStart: 18 * 60, quietEnd: 9 * 60 });
    expect(nextAllowed(new Date("2027-01-08T19:00:00Z"), bizQuiet).toISOString()).toBe("2027-01-11T09:00:00.000Z"); // Fri evening → Mon 09:00
  });

  it("is a no-op without a window", () => {
    const d = new Date("2027-01-09T03:00:00Z");
    expect(nextAllowed(d, w({}))).toBe(d);
  });

  it("converts HH:MM", () => {
    expect(hhmmToMinutes("21:30")).toBe(1290);
    expect(hhmmToMinutes("24:00")).toBeNull();
    expect(minutesToHHMM(485)).toBe("08:05");
  });
});
