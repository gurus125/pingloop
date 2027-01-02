"use client";
import { createContext, useContext, useMemo, type ReactNode } from "react";
import { createTranslator } from "./translate";
import { en, type Messages } from "./messages/en";
import type { Locale } from "./config";

const I18nContext = createContext<{ locale: Locale; messages: Messages }>({ locale: "en", messages: en });

export function I18nProvider({ locale, messages, children }: { locale: Locale; messages: Messages; children: ReactNode }) {
  const value = useMemo(() => ({ locale, messages }), [locale, messages]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

/** `t("nav.home")`, `tp("loops.daysLeft", 3)` and the active locale, in Client Components. */
export function useT() {
  const { locale, messages } = useContext(I18nContext);
  return useMemo(() => createTranslator(messages, locale), [messages, locale]);
}
