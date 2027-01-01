import type { Metadata } from "next";

export const metadata: Metadata = { title: "Privacy Policy" };

// Template policy describing what the software actually does. The operator must review it
// with counsel and fill in the bracketed details before launch.
export default function PrivacyPage() {
  return (
    <article className="prose-sm space-y-5 text-[15px] leading-relaxed [&_h2]:mt-8 [&_h2]:text-lg [&_h2]:font-semibold [&_li]:ml-5 [&_li]:list-disc">
      <h1 className="text-3xl font-semibold tracking-tight">Privacy Policy</h1>
      <p className="rounded-xl bg-warning/10 p-3 text-sm text-muted-foreground">
        Template — the operator of this PingLoop instance must review this policy with legal counsel and replace the bracketed placeholders before going live.
      </p>
      <p>Last updated: [date]. Operator: [company name, address, contact email].</p>
      <h2>What we collect</h2>
      <ul>
        <li>Account data: your email address, name, time zone and a salted hash of your password (never the password itself).</li>
        <li>Content you create: contacts (names, phone numbers, email addresses, notes), messages and schedules.</li>
        <li>Delivery data: message status, provider message IDs, replies received from your contacts, and delivery receipts.</li>
        <li>Channel credentials you provide (e.g. WhatsApp access token, SMTP password) — encrypted at rest and never shown back.</li>
        <li>Security logs: sign-in times, IP address and device/browser string, kept for fraud prevention.</li>
      </ul>
      <h2>How we use it</h2>
      <ul>
        <li>To send the messages you schedule, track their delivery and stop when your contact replies.</li>
        <li>To secure your account (sign-in, password reset, abuse prevention).</li>
        <li>We do not sell personal data and do not use message content for advertising.</li>
      </ul>
      <h2>Processors</h2>
      <p>Messages are delivered through the providers you connect (Meta WhatsApp Business Cloud API, your SMTP provider or Resend). Hosting: [hosting provider, region].</p>
      <h2>Your contacts&apos; data</h2>
      <p>
        You are the controller of your contacts&apos; data and must have a lawful basis (such as consent) to message them. Recipients can opt out at any time by replying STOP on WhatsApp or using the unsubscribe link in
        emails; PingLoop then blocks further messages to them from your account.
      </p>
      <h2>Retention</h2>
      <p>Your data is kept while your account is active. Raw webhook logs are deleted after 30 days and detailed delivery events after 180 days. Deleting your account permanently removes your data.</p>
      <h2>Your rights</h2>
      <p>You can export your data (Settings → Export) and delete your account at any time (Settings → Delete account). Contact [privacy email] for any other request.</p>
    </article>
  );
}
