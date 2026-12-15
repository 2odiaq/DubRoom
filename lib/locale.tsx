"use client";

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { formatLabel, localeCookie, pageText, type Locale } from "./language";
import { localizeMessage } from "./localize-message";
import { starterScene } from "./starter-language";
import type { Scene } from "./types";

function translations(locale: Locale) {
  return {
    locale,
    t: (en: string, uk: string) => locale === "uk" ? uk : en,
    label: (value: string) => formatLabel(value, locale),
    sceneText: (scene: Scene) => starterScene(scene, locale),
    message: (error: string) => localizeMessage(error, locale),
  };
}

const LocaleContext = createContext<(ReturnType<typeof translations> & {
  setLocale: (locale: Locale) => void;
}) | null>(null);

export function LocaleProvider({ initialLocale, children }: { initialLocale: Locale; children: ReactNode }) {
  const [locale, setLanguage] = useState(initialLocale);
  const setLocale = useCallback((next: Locale) => {
    document.cookie = `${localeCookie}=${next}; Path=/; Max-Age=31536000; SameSite=Lax`;
    document.documentElement.lang = next;
    document.title = pageText[next].title;
    document.querySelector('meta[name="description"]')?.setAttribute("content", pageText[next].description);
    setLanguage(next);
  }, []);
  const value = useMemo(() => ({ ...translations(locale), setLocale }), [locale, setLocale]);
  return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>;
}

export function useLocale() {
  const context = useContext(LocaleContext);
  if (!context) throw new Error("Missing LocaleProvider");
  return context;
}
