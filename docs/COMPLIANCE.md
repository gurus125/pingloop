# Compliance notes (not legal advice)

## Consent and opt-out
- Users agree to the Terms, which require that contacts have agreed to be messaged.
- **WhatsApp**: the Business Messaging Policy requires opt-in and honouring opt-outs. Replies such as STOP, UNSUBSCRIBE or "band karo" add the number to the account's do-not-contact list and stop all loops to it on WhatsApp.
- **Email**: every automated follow-up carries one-click unsubscribe (RFC 8058) and a footer link. Unsubscribes, hard bounces and spam complaints are suppressed.
- Suppressions can only be removed manually, and the UI warns that the contact must have re-consented first.

## Anti-abuse
- Verified email is required before a channel can go live.
- Per-user rolling daily send cap (`DAILY_SEND_LIMIT_PER_USER`), a cap on open loops (`MAX_ACTIVE_LOOPS_PER_USER`), and per-user rate limits on creating loops and on test sends.
- An audit log records sign-ins, failures, password and email changes, integration changes and session revocations.

## Data protection (GDPR / DPDP style)
- **Access and portability**: Settings → Security & data → Export all data (JSON) and message history (CSV).
- **Erasure**: Settings → Security & data → Delete account removes all of the user's data (cascading deletes).
- **Retention**: raw webhook payloads are kept for 30 days and delivery events for 180 days (configurable); messages are kept until deleted.
- **Security**: see SECURITY.md. Channel credentials are encrypted at rest.
- **Still to do**: the operator must fill in the legal entity and hosting details in `/privacy` and `/terms`, sign data processing agreements with the hosting, email and Meta providers, and decide on data residency.
