import { NextResponse } from "next/server";
import { apiHandler, requireApiUser } from "@/lib/auth";
import { updateFollowupSchema } from "@/lib/validation";
import { deleteFollowup, getFollowup, updateFollowup, HttpError } from "@/lib/data/followups";
import { getMessageEvents } from "@/lib/data/misc";

type Ctx = { params: Promise<{ id: string }> };

export const GET = apiHandler<Ctx>(async (req, { params }) => {
  const user = await requireApiUser(req);
  const { id } = await params;
  const data = await getFollowup(user.id, id);
  if (!data) throw new HttpError(404, "Follow-up not found");
  const events = await getMessageEvents(user.id, data.messages.map((m) => m.id));
  return NextResponse.json({ ...data, events });
});

export const PATCH = apiHandler<Ctx>(async (req, { params }) => {
  const user = await requireApiUser(req);
  const { id } = await params;
  const patch = updateFollowupSchema.parse(await req.json());
  const followup = await updateFollowup(user.id, id, patch);
  return NextResponse.json({ followup });
});

export const DELETE = apiHandler<Ctx>(async (req, { params }) => {
  const user = await requireApiUser(req);
  const { id } = await params;
  await deleteFollowup(user.id, id);
  return NextResponse.json({ ok: true });
});
