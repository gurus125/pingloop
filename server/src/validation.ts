import { z } from "zod";
import { normalizePhone } from "./phone";

const phoneField = z
  .string()
  .trim()
  .optional()
  .nullable()
  .transform((v, ctx) => {
    if (!v) return null;
    const n = normalizePhone(v);
    if (!n) {
      ctx.addIssue({ code: "custom", message: "Use international format, e.g. +91 98765 43210" });
      return z.NEVER;
    }
    return n;
  });

const emailField = z
  .string()
  .trim()
  .optional()
  .nullable()
  .transform((v, ctx) => {
    if (!v) return null;
    const ok = z.email().safeParse(v);
    if (!ok.success) {
      ctx.addIssue({ code: "custom", message: "Enter a valid email address" });
      return z.NEVER;
    }
    return v.toLowerCase();
  });

export const channelSchema = z.enum(["whatsapp", "email"]);
export const prioritySchema = z.enum(["low", "normal", "high", "urgent"]);

export const createFollowupSchema = z
  .object({
    contactId: z.uuid().optional().nullable(),
    contactName: z.string().trim().min(1, "Who are you following up with?").max(120),
    phone: phoneField,
    email: emailField,
    channels: z.array(channelSchema).min(1, "Pick at least one channel").max(2),
    subject: z.string().trim().max(200).optional().nullable(),
    initialMessage: z.string().trim().min(1, "Write a message").max(4096),
    followupMessage: z.string().trim().max(4096).optional().nullable(),
    intervalMinutes: z.number().int().min(1).max(525600),
    deadline: z.coerce.date().optional().nullable(),
    startAt: z.coerce.date().optional().nullable(),
    priority: prioritySchema.default("normal"),
    maxAttempts: z.number().int().min(1).max(50).default(3),
    stopOnReply: z.boolean().default(true),
    escalateAfter: z.number().int().min(1).max(49).optional().nullable(),
    attachmentId: z.uuid().optional().nullable(),
  })
  .superRefine((v, ctx) => {
    if (v.attachmentId && v.channels.includes("whatsapp") && v.initialMessage.length > 1024)
      ctx.addIssue({ code: "custom", path: ["initialMessage"], message: "With an attachment, WhatsApp messages can be up to 1,024 characters" });
    if (v.escalateAfter && v.channels.length < 2)
      ctx.addIssue({ code: "custom", path: ["escalateAfter"], message: "Escalation needs two channels" });
    if (v.escalateAfter && v.escalateAfter >= v.maxAttempts)
      ctx.addIssue({ code: "custom", path: ["escalateAfter"], message: "The second channel would never be used with this many messages" });
    if (v.channels.includes("whatsapp") && !v.phone)
      ctx.addIssue({ code: "custom", path: ["phone"], message: "WhatsApp needs a phone number" });
    if (v.channels.includes("email") && !v.email)
      ctx.addIssue({ code: "custom", path: ["email"], message: "Email needs an email address" });
    const start = v.startAt ?? new Date();
    if (v.deadline && v.deadline.getTime() <= start.getTime())
      ctx.addIssue({ code: "custom", path: ["deadline"], message: "Deadline must be after the first message" });
    if (v.startAt && v.startAt.getTime() < Date.now() - 5 * 60_000)
      ctx.addIssue({ code: "custom", path: ["startAt"], message: "Start time is in the past" });
  });

export type CreateFollowupInput = z.infer<typeof createFollowupSchema>;

export const updateFollowupSchema = z.object({
  subject: z.string().trim().max(200).optional().nullable(),
  followupMessage: z.string().trim().max(4096).optional().nullable(),
  intervalMinutes: z.number().int().min(1).max(525600).optional(),
  deadline: z.coerce.date().optional().nullable(),
  priority: prioritySchema.optional(),
  maxAttempts: z.number().int().min(1).max(50).optional(),
  stopOnReply: z.boolean().optional(),
});

export const followupActionSchema = z.object({
  action: z.enum(["pause", "resume", "cancel", "complete", "send_now"]),
});

export const contactSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    phone: phoneField,
    email: emailField,
    notes: z.string().trim().max(2000).optional().nullable(),
  })
  .refine((v) => v.phone || v.email, { message: "Add a phone number or an email", path: ["phone"] });

export const whatsappIntegrationSchema = z.object({
  mode: z.enum(["mock", "live"]),
  phoneNumberId: z.string().trim().regex(/^\d*$/, "Digits only").max(32).optional().default(""),
  businessAccountId: z.string().trim().regex(/^\d*$/, "Digits only").max(32).optional().default(""),
  displayPhone: z.string().trim().max(32).optional().default(""),
  accessToken: z.string().trim().max(1024).optional(), // omitted => keep existing
  appSecret: z.string().trim().max(256).optional(),
  useTemplate: z.boolean().default(false),
  currentPassword: z.string().max(200).optional(),
  templateName: z.string().trim().max(512).optional().default(""),
  templateLanguage: z.string().trim().max(16).optional().default("en"),
  templateHasBodyParam: z.boolean().default(true),
  templateParams: z.enum(["message", "name_message"]).default("message"),
  mediaTemplateImage: z.string().trim().max(512).optional().default(""),
  mediaTemplateDocument: z.string().trim().max(512).optional().default(""),
});

export const emailIntegrationSchema = z.object({
  mode: z.enum(["mock", "live"]),
  provider: z.enum(["smtp", "resend"]).default("smtp"),
  fromName: z.string().trim().max(120).optional().default(""),
  fromEmail: z.union([z.literal(""), z.email()]).optional().default(""),
  replyTo: z.union([z.literal(""), z.email()]).optional().default(""),
  smtpHost: z.string().trim().max(255).optional().default(""),
  smtpPort: z.coerce.number().int().min(1).max(65535).optional().default(587),
  smtpSecure: z.boolean().default(false),
  smtpUser: z.string().trim().max(255).optional().default(""),
  smtpPassword: z.string().max(1024).optional(),
  resendApiKey: z.string().trim().max(256).optional(),
  currentPassword: z.string().max(200).optional(),
  // IMAP reply polling
  imapEnabled: z.boolean().default(false),
  imapHost: z.string().trim().max(255).optional().default(""),
  imapPort: z.coerce.number().int().min(1).max(65535).optional().default(993),
  imapSecure: z.boolean().default(true),
  imapUser: z.string().trim().max(255).optional().default(""),
  imapPassword: z.string().max(1024).optional(),
});

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export const profileSchema = z.object({
  fullName: z.string().trim().max(120).optional().nullable(),
  timezone: z.string().trim().max(64).refine(isValidTimeZone, "Unknown time zone"),
  defaultChannels: z.array(channelSchema).min(1).max(2).optional(),
  defaultIntervalMinutes: z.number().int().min(1).max(525600).optional(),
  quietHoursStart: z.number().int().min(0).max(1439).nullable().optional(),
  quietHoursEnd: z.number().int().min(0).max(1439).nullable().optional(),
  businessDaysOnly: z.boolean().optional(),
  emailSignature: z.string().max(1000).nullable().optional(),
});

export const templateSchema = z.object({
  name: z.string().trim().min(1).max(80),
  body: z.string().trim().min(1).max(4096),
});
