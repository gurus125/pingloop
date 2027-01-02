import Link from "next/link";
import { Logo } from "@/components/logo";

export default function PublicLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="pt-safe min-h-dvh">
      <header className="mx-auto flex h-16 max-w-3xl items-center px-5">
        <Link href="/">
          <Logo />
        </Link>
      </header>
      <main className="mx-auto max-w-3xl px-5 pb-20">{children}</main>
    </div>
  );
}
