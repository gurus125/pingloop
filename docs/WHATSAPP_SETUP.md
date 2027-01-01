# Connecting WhatsApp (Meta Cloud API)

## 1. Create the app and get a test number
1. Go to <https://developers.facebook.com/apps> → **Create app** → type **Business** → add the **WhatsApp** product.
2. Under **WhatsApp → API Setup** you get a free test number. Note the **Phone number ID** and the **WhatsApp Business Account ID**.
3. Add up to five recipient numbers to the test number's allow list. Until you do, sends fail with error 131030, which PingLoop shows with a hint.

## 2. Create a permanent token
Temporary tokens expire after 24 hours.
1. In **Business Settings → Users → System users**, create a system user (Admin).
2. **Assign assets**: your app, plus the WhatsApp account with full control.
3. **Generate token** with the permissions `whatsapp_business_messaging` and `whatsapp_business_management`.

## 3. Connect PingLoop
1. **Settings → Channels → WhatsApp → Live.** Enter the Phone number ID, Business Account ID and token, then press **Save** and **Test connection**. A verified email is required before a channel can go live.
2. **Send test** to your own number to confirm delivery.

## 4. Webhooks (receipts and replies)
1. In **WhatsApp → Configuration → Webhook**:
   - **Callback URL**: `https://<your-domain>/api/webhooks/whatsapp`
   - **Verify token**: the value of `WHATSAPP_WEBHOOK_VERIFY_TOKEN`
2. Subscribe to the **messages** field.
3. Set `WHATSAPP_APP_SECRET` to the app secret (**App settings → Basic**). In production, unsigned or invalidly signed payloads are rejected.

## 5. Templates and the 24-hour rule
WhatsApp only allows free-form text within 24 hours of the contact's last message. For cold follow-ups:
1. In **WhatsApp Manager → Message templates**, create a **Utility** template whose body contains one variable, e.g. `Hi! {{1}}`.
2. Once it's approved, go to **Settings → Channels → Load approved templates** and pick it.

PingLoop then sends free-form text inside the window and the template (with your message as `{{1}}`) outside it. Turn on **Always send as template** to use it every time.

## 6. Quick-reply buttons (optional)
Add quick-reply buttons to your template so contacts can answer with one tap:
- **Done ✅** (payload `PINGLOOP_DONE`): completes the loop, like any reply.
- **Remind me later** (payload `PINGLOOP_LATER`): keeps the loop active and pushes the next message back one interval.

Button titles containing "later", "snooze" or "remind" are treated as snoozes even without the payload.

## 7. Going to production
- Add a real phone number in WhatsApp Manager, verify your business, and submit the app for review if required.
- Messaging limits start at 250 business-initiated conversations per 24 hours and grow with quality. **Test connection** shows the quality rating and tier.
- Only message people who opted in. PingLoop enforces STOP replies automatically.
