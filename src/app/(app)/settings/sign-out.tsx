"use client";
import { useRouter } from "next/navigation";
import { LogOut } from "lucide-react";
import { createClient } from "@/lib/supabase/client";

export function SignOutButton() {
  const router = useRouter();
  return (
    <button
      data-testid="sign-out"
      onClick={async () => {
        await createClient().auth.signOut();
        router.replace("/login");
        router.refresh();
      }}
      className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-destructive/10 px-3 text-sm font-medium text-destructive"
    >
      <LogOut className="size-4" /> Sign out
    </button>
  );
}
