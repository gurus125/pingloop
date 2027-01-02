"use client";
import { useEffect } from "react";
import { useRouter, usePathname } from "next/navigation";
import { useTheme } from "next-themes";

/**
 * Native glue when running inside the Capacitor Android shell:
 *  - hardware back button navigates back, or exits from a root tab
 *  - status bar follows light/dark theme
 *  - splash screen hides once the first screen has rendered
 * No-ops in a normal browser.
 */
const ROOTS = ["/dashboard", "/loops", "/contacts", "/settings", "/login", "/"];

export function NativeBridge() {
  const router = useRouter();
  const pathname = usePathname();
  const { resolvedTheme } = useTheme();

  useEffect(() => {
    let cleanup: (() => void) | undefined;
    (async () => {
      const { Capacitor } = await import("@capacitor/core");
      if (!Capacitor.isNativePlatform()) return;
      document.documentElement.classList.add("native");
      const { App } = await import("@capacitor/app");
      const { SplashScreen } = await import("@capacitor/splash-screen");
      SplashScreen.hide().catch(() => {});
      const handle = await App.addListener("backButton", ({ canGoBack }) => {
        if (ROOTS.includes(window.location.pathname) || !canGoBack) App.exitApp();
        else router.back();
      });
      cleanup = () => void handle.remove();
    })();
    return () => cleanup?.();
  }, [router]);

  useEffect(() => {
    (async () => {
      const { Capacitor } = await import("@capacitor/core");
      if (!Capacitor.isNativePlatform()) return;
      const { StatusBar, Style } = await import("@capacitor/status-bar");
      const dark = resolvedTheme === "dark";
      StatusBar.setStyle({ style: dark ? Style.Dark : Style.Light }).catch(() => {});
      StatusBar.setBackgroundColor({ color: dark ? "#0f1617" : "#fbfdfc" }).catch(() => {});
    })();
  }, [resolvedTheme, pathname]);

  return null;
}
