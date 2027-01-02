/** Minimal RFC 4180 CSV parser (quoted fields, escaped quotes, CRLF/LF, BOM). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const s = text.replace(/^\ufeff/, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"') {
        if (s[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(field);
      if (row.some((f) => f.trim() !== "")) rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f.trim() !== "")) rows.push(row);
  return rows;
}

const ALIASES: Record<string, "name" | "phone" | "email" | "notes"> = {
  name: "name", "full name": "name", contact: "name", "contact name": "name",
  phone: "phone", mobile: "phone", whatsapp: "phone", "phone number": "phone", number: "phone", "mobile number": "phone",
  email: "email", "e-mail": "email", "email address": "email", mail: "email",
  notes: "notes", note: "notes", comments: "notes",
};

export function mapHeader(header: string[]): Partial<Record<"name" | "phone" | "email" | "notes", number>> {
  const out: Partial<Record<"name" | "phone" | "email" | "notes", number>> = {};
  header.forEach((h, i) => {
    const key = ALIASES[h.trim().toLowerCase()];
    if (key && out[key] === undefined) out[key] = i;
  });
  return out;
}
