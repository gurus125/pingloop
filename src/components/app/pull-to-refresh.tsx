"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2, ArrowDown } from "lucide-react";

const THRESHOLD = 70;

/** Touch pull-to-refresh for mobile lists: pull down at the top of the page to re-fetch. */
export function PullToRefresh({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [pull, setPull] = useState(0);
  const [pending, start] = useTransition();
  const startY = useRef<number | null>(null);

  useEffect(() => {
    const onStart = (e: TouchEvent) => {
      startY.current = window.scrollY <= 0 && e.touches.length === 1 ? e.touches[0].clientY : null;
    };
    const onMove = (e: TouchEvent) => {
      if (startY.current == null) return;
      const d = e.touches[0].clientY - startY.current;
      setPull(d > 0 ? Math.min(110, d * 0.5) : 0);
    };
    const onEnd = () => {
      setPull((p) => {
        if (p >= THRESHOLD) start(() => router.refresh());
        return 0;
      });
      startY.current = null;
    };
    window.addEventListener("touchstart", onStart, { passive: true });
    window.addEventListener("touchmove", onMove, { passive: true });
    window.addEventListener("touchend", onEnd);
    return () => {
      window.removeEventListener("touchstart", onStart);
      window.removeEventListener("touchmove", onMove);
      window.removeEventListener("touchend", onEnd);
    };
  }, [router]);

  const visible = pull > 8 || pending;
  return (
    <>
      <div
        aria-hidden={!visible}
        className="pointer-events-none flex items-center justify-center overflow-hidden text-muted-foreground transition-[height] md:hidden"
        style={{ height: pending ? 40 : pull }}
      >
        {pending ? <Loader2 className="size-5 animate-spin" /> : <ArrowDown className="size-5 transition-transform" style={{ transform: `rotate(${pull >= THRESHOLD ? 180 : 0}deg)` }} />}
      </div>
      {children}
    </>
  );
}
