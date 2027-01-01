import type { Metadata } from "next";

export const metadata: Metadata = { title: "Terms of Service" };

export default function TermsPage() {
  return (
    <article className="space-y-5 text-[15px] leading-relaxed [&_h2]:mt-8 [&_h2]:text-lg [&_h2]:font-semibold [&_li]:ml-5 [&_li]:list-disc">
      <h1 className="text-3xl font-semibold tracking-tight">Terms of Service</h1>
      <p className="rounded-xl bg-warning/10 p-3 text-sm text-muted-foreground">
        Template — review with legal counsel and replace the bracketed placeholders before going live.
      </p>
      <p>These terms govern your use of PingLoop operated by [company name] (&quot;we&quot;).</p>
      <h2>Acceptable use</h2>
      <ul>
        <li>Only message people who have agreed to be contacted by you, and honour opt-outs. PingLoop enforces STOP replies and unsubscribe links automatically.</li>
        <li>No spam, harassment, unlawful content, or bulk unsolicited messaging.</li>
        <li>When using WhatsApp you must comply with the WhatsApp Business Messaging Policy and Commerce Policy; when sending email you must comply with applicable anti-spam laws.</li>
        <li>We may suspend accounts that violate these rules, and we apply sending limits to prevent abuse.</li>
      </ul>
      <h2>Your content and credentials</h2>
      <p>You keep ownership of your content. You are responsible for the channel accounts and credentials you connect and for the messages sent from them.</p>
      <h2>Service</h2>
      <p>
        We work to deliver scheduled messages reliably, but delivery ultimately depends on third-party providers (Meta, email providers) and on recipients. The service is provided &quot;as is&quot; to the extent permitted by law.
      </p>
      <h2>Termination</h2>
      <p>You may delete your account at any time. [Governing law and jurisdiction].</p>
    </article>
  );
}
