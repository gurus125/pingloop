"use client";
import { LogOut } from "lucide-react";
import { signOut } from "@/lib/client-api";

export function SignOutButton() {
  return (
    <button
      data-testid="sign-out"
      onClick={() => signOut()}
      className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-destructive/10 px-3 text-sm font-medium text-destructive"
    >
      <LogOut className="size-4" /> Sign out
    </button>
  );
}
