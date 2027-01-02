// Minimal E.164 normalisation. We deliberately avoid guessing a country code:
// the user must include it ("+91 98765 43210" or "0091..."). WhatsApp Cloud API
// expects digits only (no "+") in the `to` field; we store with "+".

export function normalizePhone(input: string | null | undefined): string | null {
  if (!input) return null;
  let s = input.trim();
  if (!s) return null;
  s = s.replace(/[\s\-().]/g, "");
  if (s.startsWith("00")) s = "+" + s.slice(2);
  if (!s.startsWith("+")) return null;
  const digits = s.slice(1);
  if (!/^[1-9]\d{6,14}$/.test(digits)) return null;
  return "+" + digits;
}

export function toWhatsAppRecipient(e164: string): string {
  return e164.replace(/^\+/, "");
}

export function formatPhone(e164: string | null | undefined): string {
  if (!e164) return "";
  // Light grouping for display only.
  const d = e164.replace(/^\+/, "");
  if (d.length <= 4) return e164;
  return `+${d.slice(0, d.length - 10 > 0 ? d.length - 10 : 1)} ${d.slice(d.length - 10 > 0 ? d.length - 10 : 1).replace(/(\d{5})(\d+)/, "$1 $2")}`;
}
