"use client";
import { useRouter, useSearchParams, usePathname } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { Search, Loader2 } from "lucide-react";

export function SearchInput({ placeholder = "Search" }: { placeholder?: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [value, setValue] = useState(params.get("q") ?? "");
  const [pending, start] = useTransition();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    timer.current = setTimeout(() => {
      timer.current = null;
      const p = new URLSearchParams(params.toString());
      if (value) p.set("q", value);
      else p.delete("q");
      if (p.toString() !== params.toString()) start(() => router.replace(`${pathname}?${p.toString()}`));
    }, 250);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [value, params, pathname, router]);

  // If the user taps a result before the debounce fires, drop the pending URL update —
  // otherwise it would run mid-navigation and pull them back to this list.
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (timer.current && (e.target as Element | null)?.closest?.("a[href]")) {
        clearTimeout(timer.current);
        timer.current = null;
      }
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);

  return (
    <div className="relative">
      {pending ? (
        <Loader2 className="absolute top-1/2 left-3 size-4 -translate-y-1/2 animate-spin text-muted-foreground" />
      ) : (
        <Search className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
      )}
      <input
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
        type="search"
        enterKeyHint="search"
        className="h-10 w-full rounded-xl border bg-card pr-3 pl-9 text-sm outline-none focus:ring-2 focus:ring-ring/30"
      />
    </div>
  );
}
