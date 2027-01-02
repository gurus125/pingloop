import type { Channel, FollowupStatus, MessageStatus, Priority } from "@shared/types";
import { tEn, type T } from "@/i18n/translate";

export function followupStatusLabel(status: FollowupStatus, reason?: string | null, attemptsMade = 1, t: T = tEn): string {
  if (status === "active" && attemptsMade === 0) return t("status.scheduled");
  if (status === "completed" && reason === "replied") return t("status.replied");
  if (status === "expired" && reason === "deadline") return t("status.overdue");
  return t(`status.${status}`);
}

export function messageStatusLabel(status: MessageStatus, channel?: Channel, isMock?: boolean, t: T = tEn): string {
  if (isMock && status !== "received") return t("messageStatus.simulated");
  if (isMock && status === "received") return t("messageStatus.simulatedReply");
  switch (status) {
    case "sent":
      return t(channel === "email" ? "messageStatus.sentEmail" : "messageStatus.sent");
    case "read":
      return t(channel === "email" ? "messageStatus.readEmail" : "messageStatus.read");
    default:
      return t(`messageStatus.${status}`);
  }
}

export function priorityLabel(priority: Priority, t: T = tEn): string {
  return t(`priority.${priority}`);
}
