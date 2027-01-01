import Link from "next/link";
import { ArrowRight, CheckCheck, Mail, MessageCircle, Repeat, ShieldCheck, Timer, Zap } from "lucide-react";
import { Logo } from "@/components/logo";
import { ThemeToggle } from "@/components/theme-toggle";

export default function Landing() {
  return (
    <div className="pt-safe min-h-dvh overflow-x-hidden">
      <header className="mx-auto flex h-16 max-w-6xl items-center justify-between px-5">
        <Logo />
        <div className="flex items-center gap-2">
          <ThemeToggle className="hidden sm:inline-flex" />
          <Link href="/login" className="h-9 rounded-xl px-3 text-sm leading-9 font-medium text-muted-foreground hover:text-foreground">
            Sign in
          </Link>
          <Link href="/signup" className="h-9 rounded-xl bg-foreground px-3.5 text-sm leading-9 font-semibold text-background">
            Get started
          </Link>
        </div>
      </header>

      <section className="relative mx-auto grid max-w-6xl items-center gap-12 px-5 pt-10 pb-20 md:grid-cols-[1.1fr_1fr] md:pt-20">
        <div className="pointer-events-none absolute -top-40 left-1/2 -z-10 size-[600px] -translate-x-1/2 rounded-full bg-primary/15 blur-3xl" />
        <div>
          <span className="inline-flex items-center gap-2 rounded-full border bg-card px-3 py-1 text-xs font-medium text-muted-foreground">
            <span className="size-1.5 rounded-full bg-primary" /> WhatsApp Business + Email, on autopilot
          </span>
          <h1 className="mt-5 text-4xl leading-[1.05] font-semibold tracking-tight text-balance sm:text-5xl md:text-6xl">
            One touch.
            <br />
            <span className="text-primary">Every follow-up handled.</span>
          </h1>
          <p className="mt-5 max-w-lg text-lg text-pretty text-muted-foreground">
            Write the message once and press Done. PingLoop sends it, nudges on your schedule, and stops the moment they reply — even when your phone is off.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link href="/signup" className="inline-flex h-12 items-center gap-2 rounded-2xl bg-primary px-6 font-semibold text-primary-foreground shadow-lg shadow-primary/25 transition hover:brightness-105">
              Start free <ArrowRight className="size-4" />
            </Link>
            <Link href="/login" className="inline-flex h-12 items-center rounded-2xl border bg-card px-6 font-medium">
              I have an account
            </Link>
          </div>
          <div className="mt-8 flex flex-wrap gap-x-6 gap-y-2 text-sm text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="size-4 text-primary" /> Official Meta Cloud API
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Zap className="size-4 text-primary" /> Runs in the cloud, 24/7
            </span>
          </div>
        </div>

        {/* Phone mockup */}
        <div className="relative mx-auto w-full max-w-[330px]">
          <div className="rounded-[2.5rem] border-8 border-foreground/90 bg-background shadow-2xl">
            <div className="flex items-center gap-3 border-b px-4 pt-6 pb-3">
              <span className="flex size-9 items-center justify-center rounded-full bg-amber-500/15 text-sm font-semibold text-amber-800 dark:text-amber-300">RK</span>
              <div className="flex-1">
                <div className="text-sm font-semibold">Rahul Kapoor</div>
                <div className="text-[11px] text-muted-foreground">Proposal sign-off · 2 of 4 sent</div>
              </div>
              <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-medium text-primary">Active</span>
            </div>
            <div className="chat-wallpaper space-y-2 rounded-b-[2rem] p-3 pb-5">
              <Bubble out channel="whatsapp" time="Mon 10:00" status="read">
                Hi Rahul, could you send over the signed proposal today?
              </Bubble>
              <Bubble out channel="email" time="Tue 10:00" status="delivered">
                Gentle reminder about the proposal 🙏
              </Bubble>
              <Bubble time="Tue 11:42">Signing it now — sorry for the delay!</Bubble>
              <div className="flex justify-center pt-1">
                <span className="inline-flex items-center gap-1 rounded-full bg-success/15 px-2.5 py-1 text-[11px] font-medium text-success">
                  <CheckCheck className="size-3" /> Replied — loop complete
                </span>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="border-y bg-muted/30">
        <div className="mx-auto grid max-w-6xl gap-4 px-5 py-16 md:grid-cols-3">
          {[
            { icon: MessageCircle, title: "Compose like a chat", body: "Contact, message, channel, cadence, deadline. One screen, one DONE button." },
            { icon: Repeat, title: "Follows up for you", body: "Custom intervals, max attempts, deadlines, pause and resume. Never a duplicate send." },
            { icon: Timer, title: "Stops on reply", body: "Replies on WhatsApp or email close the loop automatically. Delivery and read receipts tracked." },
          ].map((f) => (
            <div key={f.title} className="rounded-2xl border bg-card p-6">
              <f.icon className="size-5 text-primary" />
              <h3 className="mt-4 font-semibold">{f.title}</h3>
              <p className="mt-1.5 text-sm text-muted-foreground">{f.body}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-5 py-20 text-center">
        <h2 className="text-3xl font-semibold tracking-tight">Stop remembering to chase.</h2>
        <p className="mx-auto mt-3 max-w-md text-muted-foreground">On the web and on Android — the same account, the same loops.</p>
        <Link href="/signup" className="mt-8 inline-flex h-12 items-center gap-2 rounded-2xl bg-primary px-6 font-semibold text-primary-foreground">
          Create your account <ArrowRight className="size-4" />
        </Link>
      </section>

      <footer className="border-t">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-5 py-6 text-xs text-muted-foreground">
          <span>© {new Date().getFullYear()} PingLoop</span>
          <span className="flex gap-4">
            <Link href="/privacy" className="hover:text-foreground">Privacy</Link>
            <Link href="/terms" className="hover:text-foreground">Terms</Link>
            <span className="hidden sm:inline">WhatsApp is a trademark of Meta Platforms, Inc.</span>
          </span>
        </div>
      </footer>
    </div>
  );
}

function Bubble({ children, out, time, status, channel }: { children: React.ReactNode; out?: boolean; time: string; status?: "read" | "delivered"; channel?: "whatsapp" | "email" }) {
  return (
    <div className={out ? "flex justify-end" : "flex justify-start"}>
      <div className={`max-w-[85%] rounded-2xl px-3 py-2 text-[13px] shadow-sm ${out ? "rounded-tr-md bg-bubble-out text-bubble-out-foreground" : "rounded-tl-md bg-bubble-in"}`}>
        {channel && (
          <div className={`mb-0.5 flex items-center gap-1 text-[10px] ${out ? "text-bubble-meta" : "text-muted-foreground"}`}>
            {channel === "whatsapp" ? <MessageCircle className="size-2.5" /> : <Mail className="size-2.5" />}
            {channel === "whatsapp" ? "WhatsApp" : "Email"}
          </div>
        )}
        {children}
        <div className={`mt-0.5 flex items-center justify-end gap-1 text-[10px] ${out ? "text-bubble-meta" : "text-muted-foreground"}`}>
          {time} {status && <CheckCheck className={`size-3 ${status === "read" ? "text-info" : ""}`} />}
        </div>
      </div>
    </div>
  );
}
