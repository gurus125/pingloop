"use client";
import { useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

/** Rough strength estimate (length + character variety − obvious patterns). 0–4. */
export function passwordScore(pw: string): number {
  if (!pw) return 0;
  let score = 0;
  if (pw.length >= 8) score++;
  if (pw.length >= 12) score++;
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(pw)).length;
  if (classes >= 2) score++;
  if (classes >= 3 && pw.length >= 10) score++;
  if (/^(.)\1+$/.test(pw) || /^(password|12345678|qwerty|pingloop)/i.test(pw)) score = 0;
  return Math.min(4, score);
}

const LABELS = ["Too weak", "Weak", "Okay", "Strong", "Very strong"];
const COLORS = ["bg-destructive", "bg-destructive", "bg-warning", "bg-success", "bg-success"];

export function PasswordInput({
  id,
  value,
  onChange,
  autoComplete,
  showStrength = false,
  className,
  ...rest
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  autoComplete: string;
  showStrength?: boolean;
  className?: string;
} & Omit<React.InputHTMLAttributes<HTMLInputElement>, "onChange" | "value" | "type" | "id">) {
  const [visible, setVisible] = useState(false);
  const score = passwordScore(value);
  return (
    <div className="space-y-1.5">
      <div className="relative">
        <Input id={id} type={visible ? "text" : "password"} autoComplete={autoComplete} value={value} onChange={(e) => onChange(e.target.value)} className={cn("pr-10", className)} {...rest} />
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          className="absolute top-1/2 right-2 -translate-y-1/2 rounded-md p-1.5 text-muted-foreground hover:text-foreground"
          aria-label={visible ? "Hide password" : "Show password"}
          aria-pressed={visible}
        >
          {visible ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
        </button>
      </div>
      {showStrength && value && (
        <div className="flex items-center gap-2" aria-live="polite">
          <div className="flex flex-1 gap-1">
            {[0, 1, 2, 3].map((i) => (
              <span key={i} className={cn("h-1 flex-1 rounded-full bg-muted", i < Math.max(1, score) && COLORS[score])} />
            ))}
          </div>
          <span className="text-[11px] text-muted-foreground">{LABELS[score]}</span>
        </div>
      )}
    </div>
  );
}
