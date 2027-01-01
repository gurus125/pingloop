import { NextResponse } from "next/server";
import { apiHandler, requireApiUser } from "@/lib/auth";
import { followupActionSchema } from "@/lib/validation";
import { applyFollowupAction } from "@/lib/data/followups";

type Ctx = { params: Promise<{ id: string }> };

export const POST = apiHandler<Ctx>(async (req, { params }) => {
  const user = await requireApiUser(req);
  const { id } = await params;
  const { action } = followupActionSchema.parse(await req.json());
  const followup = await applyFollowupAction(user.id, id, action);
  return NextResponse.json({ followup });
});
