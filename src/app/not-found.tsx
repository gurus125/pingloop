import Link from "next/link";
import { Logo } from "@/components/logo";

export default function NotFound() {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-4 px-6 text-center">
      <Logo />
      <h1 className="mt-4 text-2xl font-semibold tracking-tight">That page isn&apos;t here</h1>
      <p className="max-w-sm text-sm text-muted-foreground">The loop or contact may have been deleted, or the link is mistyped.</p>
      <Link href="/dashboard" className="mt-2 inline-flex h-10 items-center rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground">
        Back to PingLoop
      </Link>
    </div>
  );
}
