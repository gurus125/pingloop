import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { apiHandler, requireApiUser } from "@/lib/auth";
import { getFollowup, HttpError } from "@/lib/data/followups";
import { resolveChannel } from "@/lib/channels/integrations";
import { recordInbound } from "@/lib/engine/inbound";

type Ctx = { params: Promise<{ id: string }> };
const schema = z.object({ channel: z.enum(["whatsapp", "email"]), body: z.string().trim().min(1).max(2000) });

/**
 * Mock-mode only: pretend the contact replied, to exercise the reply → complete flow
 * without real credentials. Refused when the channel is live, so it can never fake a
 * real conversation. Recorded with is_mock = true and labelled in the UI.
 */
export const POST = apiHandler<Ctx>(async (req, { params }) => {
  const user = await requireApiUser(req);
  const { id } = await params;
  const { channel, body } = schema.parse(await req.json());
  const data = await getFollowup(user.id, id);
  if (!data) throw new HttpError(404, "Follow-up not found");
  const resolved = await resolveChannel(user.id, channel);
  if (resolved.mode !== "mock") throw new HttpError(409, "Simulated replies are only available while this channel is in mock mode");
  const from = channel === "whatsapp" ? data.followup.contact_phone : data.followup.contact_email;
  if (!from) throw new HttpError(422, `Contact has no ${channel === "whatsapp" ? "phone number" : "email"}`);
  const result = await recordInbound({
    channel,
    userIds: [user.id],
    fromAddress: from,
    body,
    provider: "mock",
    providerMessageId: `mock_in_${randomUUID()}`,
    replyToMessageIds: data.messages.filter((m) => m.direction === "outbound").map((m) => m.id).slice(-1),
    isMock: true,
  });
  return NextResponse.json(result);
});
