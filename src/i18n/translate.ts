import type { Messages } from "./messages/en";
import { en } from "./messages/en";
import { INTL_LOCALE, type Locale } from "./config";

type Leaves<T, P extends string = ""> = {
  [K in keyof T & string]: T[K] extends string ? `${P}${K}` : Leaves<T[K], `${P}${K}.`>;
}[keyof T & string];
type PluralPaths<T, P extends string = ""> = {
  [K in keyof T & string]: T[K] extends { one: string; other: string }
    ? `${P}${K}`
    : T[K] extends string
      ? never
      : PluralPaths<T[K], `${P}${K}.`>;
}[keyof T & string];

export type MessageKey = Leaves<Messages>;
export type PluralKey = PluralPaths<Messages>;
export type Vars = Record<string, string | number>;
export type T = (key: MessageKey, vars?: Vars) => string;

function lookup(messages: Messages, key: string): string | undefined {
  let node: unknown = messages;
  for (const part of key.split(".")) {
    if (!node || typeof node !== "object") return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === "string" ? node : undefined;
}

function interpolate(s: string, vars?: Vars) {
  return vars ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : s;
}

export function createTranslator(messages: Messages, locale: Locale) {
  const rules = new Intl.PluralRules(INTL_LOCALE[locale]);
  // English is the fallback for any string a translation doesn't have yet.
  const t: T = (key, vars) => interpolate(lookup(messages, key) ?? lookup(en, key) ?? key, vars);
  const tp = (key: PluralKey, count: number, vars?: Vars) =>
    t(`${key}.${rules.select(count) === "one" ? "one" : "other"}` as MessageKey, { count, ...vars });
  return { t, tp, locale };
}

/** English translator for code that renders without a request (defaults, tests). */
export const tEn = createTranslator(en, "en").t;
