# Email deliverability

Follow-up emails come from **your** domain and mail provider, so configure the domain properly or they will land in spam.

1. **SPF**: add your provider to the domain's SPF TXT record, e.g. `v=spf1 include:_spf.google.com include:amazonses.com ~all`. Keep to a single SPF record.
2. **DKIM**: enable DKIM signing in your provider (Google Workspace, Microsoft 365, SES, Resend, Postmark…) and publish the CNAME or TXT records they give you.
3. **DMARC**: start with `_dmarc.yourdomain.com TXT "v=DMARC1; p=none; rua=mailto:dmarc@yourdomain.com"`. Move to `p=quarantine` once reports look clean.
4. **From and Reply-To**: use the same domain you authenticated. Set **Reply-To** to an address whose replies reach PingLoop's inbound webhook if you want replies tracked.
5. **Unsubscribe**: PingLoop adds RFC 8058 one-click `List-Unsubscribe` headers and a footer link to every automated follow-up. Gmail and Yahoo require this of bulk senders, and unsubscribed addresses are blocked automatically.
6. **Bounces**: hard bounces (SMTP 550/551/553, or Resend `email.bounced` / `email.complained`) add the address to the do-not-contact list and stop its loops.
7. **Warm-up**: new domains should start with low volume. `DAILY_SEND_LIMIT_PER_USER` caps each account's daily sends (default 1000).
8. **Gmail / Google Workspace SMTP**: use `smtp.gmail.com:587` with an **app password** (this needs 2-step verification). Google limits sending to roughly 500 messages a day on free accounts and 2,000 on Workspace.
9. **Testing**: send to <https://www.mail-tester.com> and make sure SPF, DKIM and DMARC all pass.
