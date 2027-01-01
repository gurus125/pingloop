import { NextResponse } from "next/server";
import { apiHandler, requireApiUser } from "@/lib/auth";
import { contactSchema } from "@/lib/validation";
import { deleteContact, getContact, updateContact } from "@/lib/data/misc";
import { HttpError } from "@/lib/data/followups";

type Ctx = { params: Promise<{ id: string }> };

export const GET = apiHandler<Ctx>(async (req, { params }) => {
  const user = await requireApiUser(req);
  const c = await getContact(user.id, (await params).id);
  if (!c) throw new HttpError(404, "Contact not found");
  return NextResponse.json({ contact: c });
});

export const PUT = apiHandler<Ctx>(async (req, { params }) => {
  const user = await requireApiUser(req);
  const v = contactSchema.parse(await req.json());
  return NextResponse.json({ contact: await updateContact(user.id, (await params).id, v) });
});

export const DELETE = apiHandler<Ctx>(async (req, { params }) => {
  const user = await requireApiUser(req);
  await deleteContact(user.id, (await params).id);
  return NextResponse.json({ ok: true });
});
