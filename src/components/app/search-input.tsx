"use client";
import { useRouter, useSearchParams, usePathname } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { Search, Loader2 } from "lucide-react";

export function SearchInput({ placeholder = "Search" }: { placeholder?: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [value, setValue] = useState(params.get("q") ?? "");
  const [pending, start] = useTransition();
  useEffect(() => {
    const t = setTimeout(() => {
      const p = new URLSearchParams(params.toString());
      if (value) p.set("q", value);
      else p.delete("q");
      if (p.toString() !== params.toString()) start(() => router.replace(`${pathname}?${p.toString()}`));
    }, 250);
    return () => clearTimeout(t);
  }, [value, params, pathname, router]);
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
        className="h-10 w-full rounded-xl border bg-card pr-3 pl-9 text-sm outline-none focus:ring-2 focus:ring-ring/30"
      />
    </div>
  );
}
