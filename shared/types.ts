export type Channel = "whatsapp" | "email";
export type Priority = "low" | "normal" | "high" | "urgent";
export type FollowupStatus = "active" | "paused" | "completed" | "cancelled" | "expired" | "failed";
export type MessageStatus = "queued" | "sending" | "sent" | "delivered" | "read" | "failed" | "simulated" | "received";

export interface Contact {
  id: string;
  user_id: string;
  name: string;
  phone: string | null;
  email: string | null;
  notes: string | null;
  created_at: Date;
  updated_at: Date;
}

export interface Followup {
  id: string;
  user_id: string;
  contact_id: string;
  channels: Channel[];
  subject: string | null;
  initial_message: string;
  followup_message: string | null;
  interval_minutes: number;
  deadline: Date | null;
  priority: Priority;
  max_attempts: number;
  stop_on_reply: boolean;
  status: FollowupStatus;
  status_reason: string | null;
  start_at: Date;
  next_run_at: Date | null;
  attempts_made: number;
  consecutive_failures: number;
  last_attempt_at: Date | null;
  replied_at: Date | null;
  completed_at: Date | null;
  lease_until: Date | null;
  escalate_after?: number | null;
  deleted_at?: Date | null;
  attachment_id?: string | null;
  created_at: Date;
  updated_at: Date;
}

export interface FollowupWithContact extends Followup {
  contact_name: string;
  contact_phone: string | null;
  contact_email: string | null;
}

export interface Message {
  id: string;
  user_id: string;
  followup_id: string | null;
  contact_id: string | null;
  attachment_id?: string | null;
  /** Why an intended attachment wasn't sent with this message (shown in the thread). */
  attachment_note?: string | null;
  direction: "outbound" | "inbound";
  channel: Channel;
  kind: "initial" | "followup" | "reply" | "test";
  attempt_no: number | null;
  subject: string | null;
  body: string;
  to_address: string | null;
  from_address: string | null;
  status: MessageStatus;
  provider: "whatsapp_cloud" | "smtp" | "resend" | "mock" | null;
  provider_message_id: string | null;
  is_mock: boolean;
  error_code: string | null;
  error_message: string | null;
  retry_count: number;
  next_retry_at: Date | null;
  scheduled_for: Date | null;
  sent_at: Date | null;
  delivered_at: Date | null;
  read_at: Date | null;
  failed_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

export interface MessageWithContext extends Message {
  contact_name: string | null;
}

export const PRIORITY_RANK: Record<Priority, number> = { low: 0, normal: 1, high: 2, urgent: 3 };

export interface Profile {
  id: string;
  full_name: string | null;
  locale?: "en" | "hi";
  timezone: string;
  default_channels: Channel[];
  default_interval_minutes: number;
  quiet_hours_start: number | null;
  quiet_hours_end: number | null;
  business_days_only: boolean;
  email_signature: string | null;
}

export interface ContactWithStats extends Contact {
  open_loops: number;
  total_loops: number;
  last_activity: Date | null;
}

export type ChannelModes = Record<Channel, "mock" | "live">;

export interface DashboardStats {
  total: number;
  active: number;
  scheduled: number;
  paused: number;
  dueToday: number;
  overdue: number;
  completed: number;
  replied: number;
  failedMessages: number;
  sentToday: number;
  simulatedCount: number;
}

export interface IntegrationView {
  type: Channel;
  mode: "mock" | "live";
  config: Record<string, unknown>;
  hasSecret: boolean;
  status: "unverified" | "ok" | "error";
  lastError: string | null;
  lastVerifiedAt: Date | null;
}

export interface MessageEvent {
  id: number;
  message_id: string;
  event: string;
  detail: Record<string, unknown> | null;
  created_at: Date;
}

export interface AttachmentMeta {
  id: string;
  filename: string;
  mime_type: "image/jpeg" | "image/png" | "application/pdf";
  size_bytes: number;
  created_at: Date;
}
