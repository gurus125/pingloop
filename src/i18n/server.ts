import "server-only";
import { cache } from "react";
import { cookies, headers } from "next/headers";
import { LOCALE_COOKIE, isLocale, negotiateLocale, type Locale } from "./config";
import { createTranslator } from "./translate";
import { en, type Messages } from "./messages/en";

// Dictionaries load on the server only; the client receives just the active one via I18nProvider.
const dictionaries: Record<Locale, () => Promise<Messages>> = {
  en: async () => en,
  hi: () => import("./messages/hi").then((m) => m.hi),
};

/** The request's language: the saved choice (cookie), else the browser's Accept-Language. */
export const getLocale = cache(async (): Promise<Locale> => {
  const saved = (await cookies()).get(LOCALE_COOKIE)?.value;
  if (isLocale(saved)) return saved;
  return negotiateLocale((await headers()).get("accept-language"));
});

export const getI18n = cache(async () => {
  const locale = await getLocale();
  const messages = await dictionaries[locale]();
  return { messages, ...createTranslator(messages, locale) };
});
