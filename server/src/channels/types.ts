export interface SendResult {
  providerMessageId: string;
  provider: "whatsapp_cloud" | "smtp" | "resend" | "mock";
  /** What we actually know right now. Real providers only confirm acceptance ("sent"). */
  status: "sent" | "simulated";
}

export class SendError extends Error {
  constructor(
    message: string,
    public readonly transient: boolean,
    public readonly code: string = "error",
  ) {
    super(message);
    this.name = "SendError";
  }
}
