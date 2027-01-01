import { VERSION } from "./version";

// Concise OpenAPI 3.1 description of the public API surface (served at /api/docs.json).
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const json = (schema: object) => ({ content: { "application/json": { schema } } });
const ok = (schema: object = { type: "object" }) => ({ "200": { description: "OK", ...json(schema) } });
const idParam = [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }];

export function openApiDocument(serverUrl: string) {
  return {
    openapi: "3.1.0",
    info: { title: "PingLoop API", version: VERSION, description: "Follow-up automation over WhatsApp and email. Auth: session cookie or Authorization: Bearer <token>." },
    servers: [{ url: serverUrl }],
    components: {
      securitySchemes: { bearer: { type: "http", scheme: "bearer" }, cookie: { type: "apiKey", in: "cookie", name: "pl_session" } },
      schemas: {
        Error: { type: "object", properties: { error: { type: "string" }, requestId: { type: "string" }, fieldErrors: { type: "object" } } },
        CreateFollowup: {
          type: "object",
          required: ["contactName", "channels", "initialMessage", "intervalMinutes"],
          properties: {
            contactId: { type: "string", format: "uuid" },
            contactName: { type: "string" },
            phone: { type: "string", description: "E.164, e.g. +919876543210" },
            email: { type: "string", format: "email" },
            channels: { type: "array", items: { enum: ["whatsapp", "email"] } },
            subject: { type: "string" },
            initialMessage: { type: "string", description: "Supports {{first_name}}, {{name}}, {{last_name}}" },
            followupMessage: { type: "string" },
            intervalMinutes: { type: "integer", minimum: 1 },
            deadline: { type: "string", format: "date-time" },
            startAt: { type: "string", format: "date-time" },
            priority: { enum: ["low", "normal", "high", "urgent"] },
            maxAttempts: { type: "integer", minimum: 1, maximum: 50 },
            stopOnReply: { type: "boolean" },
          },
        },
        Followup: { type: "object", properties: { id: { type: "string" }, status: { enum: ["active", "paused", "completed", "cancelled", "expired", "failed"] }, next_run_at: { type: "string" }, attempts_made: { type: "integer" } } },
      },
    },
    security: [{ bearer: [] }, { cookie: [] }],
    paths: {
      "/api/auth/register": { post: { summary: "Create an account", security: [], requestBody: json({ type: "object", required: ["email", "password"], properties: { email: { type: "string" }, password: { type: "string" }, name: { type: "string" }, returnToken: { type: "boolean" } } }), responses: { "201": { description: "Created" } } } },
      "/api/auth/login": { post: { summary: "Sign in (returnToken=true → Bearer token in body)", security: [], requestBody: json({ type: "object", required: ["email", "password"], properties: { email: { type: "string" }, password: { type: "string" }, returnToken: { type: "boolean" } } }), responses: ok() } },
      "/api/auth/logout": { post: { summary: "Sign out this session", responses: ok() } },
      "/api/auth/me": { get: { summary: "Current user and profile", responses: ok() } },
      "/api/auth/forgot-password": { post: { summary: "Email a reset link", security: [], responses: ok() } },
      "/api/auth/reset-password": { post: { summary: "Set a new password with a reset token", security: [], responses: ok() } },
      "/api/auth/sessions": { get: { summary: "Signed-in devices", responses: ok() } },
      "/api/followups": {
        get: { summary: "List loops", parameters: [{ name: "filter", in: "query", schema: { enum: ["active", "scheduled", "paused", "completed", "attention", "all"] } }, { name: "q", in: "query", schema: { type: "string" } }], responses: ok() },
        post: { summary: "Start a loop", parameters: [{ name: "Idempotency-Key", in: "header", schema: { type: "string" } }], requestBody: json(ref("CreateFollowup")), responses: { "201": { description: "Created", ...json({ type: "object", properties: { followup: ref("Followup") } }) }, "422": { description: "Invalid", ...json(ref("Error")) } } },
      },
      "/api/followups/{id}": { get: { summary: "Loop with messages and events", parameters: idParam, responses: ok() }, patch: { summary: "Edit schedule", parameters: idParam, responses: ok() }, delete: { summary: "Delete", parameters: idParam, responses: ok() } },
      "/api/followups/{id}/actions": { post: { summary: "pause | resume | cancel | complete | send_now", parameters: idParam, requestBody: json({ type: "object", properties: { action: { enum: ["pause", "resume", "cancel", "complete", "send_now"] } } }), responses: ok() } },
      "/api/contacts": { get: { summary: "List contacts", responses: ok() }, post: { summary: "Create contact", responses: { "201": { description: "Created" } } } },
      "/api/messages": { get: { summary: "Message history (cursor: before=<nextCursor>)", responses: ok() } },
      "/api/messages/export.csv": { get: { summary: "History as CSV", responses: { "200": { description: "CSV" } } } },
      "/api/account/export": { get: { summary: "All account data (JSON)", responses: ok() } },
      "/api/dashboard": { get: { summary: "Home screen data", responses: ok() } },
      "/api/suppressions": { get: { summary: "Do-not-contact list", responses: ok() }, post: { summary: "Block an address", responses: { "201": { description: "Created" } } } },
      "/api/integrations": { get: { summary: "Channel configuration (no secrets)", responses: ok() } },
      "/api/webhooks/whatsapp": { get: { summary: "Meta verification", security: [] }, post: { summary: "Meta events (X-Hub-Signature-256)", security: [] } },
      "/api/webhooks/email/inbound": { post: { summary: "Inbound email replies (?secret=)", security: [] } },
      "/api/webhooks/email/resend": { post: { summary: "Resend events (Svix signature)", security: [] } },
      "/api/cron/tick": { post: { summary: "Fallback scheduler (Bearer CRON_SECRET)", security: [] } },
      "/healthz": { get: { summary: "Liveness", security: [] } },
      "/readyz": { get: { summary: "Readiness", security: [] } },
    },
  };
}
