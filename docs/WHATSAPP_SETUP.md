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

## Attachments (images and PDFs)
A loop can carry one JPEG/PNG image or PDF (up to 5 MB). It is sent with the **first successful message on each channel**. Later follow-ups don't repeat it.

WhatsApp rules (set by Meta, not PingLoop):
- **Inside the 24-hour window** (the contact messaged you in the last 24 hours): the file goes as an image or document message, with your text as the caption (1,024 characters max).
- **Outside the window**, Meta only allows approved templates. To send the file there, create a template with an **Image** header and/or a **Document** header. Give its body the same variables as your main template. Enter the names in **Settings → Channels → WhatsApp**.
- With no matching media template, PingLoop sends the text template alone. It shows "file wasn't attached" on that message in the thread and tries again with the next follow-up. It never claims a file was delivered when it wasn't.

Files are uploaded to WhatsApp once per phone number. The media id is reused for 25 days (Meta keeps them 30).
