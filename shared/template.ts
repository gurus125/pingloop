// Message variables, rendered per contact at send time (and previewed in the composer).
//   {{name}} {{first_name}} {{last_name}}   (spaces inside the braces are allowed)
// Unknown variables are left untouched so typos are visible rather than silently removed.

export const VARIABLES = [
  { key: "first_name", label: "First name" },
  { key: "name", label: "Full name" },
  { key: "last_name", label: "Last name" },
] as const;

export function renderVariables(text: string, contact: { name: string }): string {
  const full = contact.name.trim();
  const parts = full.split(/\s+/);
  const values: Record<string, string> = {
    name: full,
    first_name: parts[0] ?? full,
    last_name: parts.length > 1 ? parts[parts.length - 1] : "",
  };
  return text.replace(/\{\{\s*(\w+)\s*\}\}/g, (m, key: string) => (key.toLowerCase() in values ? values[key.toLowerCase()] : m));
}

export function hasUnknownVariables(text: string): string[] {
  const known = new Set<string>(VARIABLES.map((v) => v.key));
  return [...text.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((m) => m[1].toLowerCase()).filter((k) => !known.has(k));
}
