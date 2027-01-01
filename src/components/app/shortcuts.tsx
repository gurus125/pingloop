"use client";
import { useEffect } from "react";
import { useRouter } from "next/navigation";

/**
 * Desktop keyboard shortcuts (ignored while typing in a field):
 *   n → new follow-up · / → focus search · g h → home · g l → loops · g c → contacts · g s → settings · ? → help
 */
export function KeyboardShortcuts() {
  const router = useRouter();
  useEffect(() => {
    let prefix: string | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.metaKey || e.ctrlKey || e.altKey || (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)))) return;
      if (prefix === "g") {
        const map: Record<string, string> = { h: "/dashboard", l: "/loops", c: "/contacts", s: "/settings", i: "/history" };
        prefix = null;
        if (map[e.key]) {
          e.preventDefault();
          router.push(map[e.key]);
        }
        return;
      }
      if (e.key === "g") {
        prefix = "g";
        clearTimeout(timer);
        timer = setTimeout(() => (prefix = null), 1000);
      } else if (e.key === "n") {
        e.preventDefault();
        router.push("/new");
      } else if (e.key === "/") {
        const search = document.querySelector<HTMLInputElement>('input[type="search"]');
        if (search) {
          e.preventDefault();
          search.focus();
        }
      } else if (e.key === "?") {
        alert("Shortcuts\n\nn — new follow-up\n/ — search\ng h — home\ng l — loops\ng c — contacts\ng i — history\ng s — settings");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      clearTimeout(timer);
    };
  }, [router]);
  return null;
}
