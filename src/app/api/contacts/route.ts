import { NextResponse } from "next/server";
import { apiHandler, requireApiUser } from "@/lib/auth";
import { contactSchema } from "@/lib/validation";
import { createContact, listContacts } from "@/lib/data/misc";

export const GET = apiHandler(async (req) => {
  const user = await requireApiUser(req);
  const q = new URL(req.url).searchParams.get("q") ?? undefined;
  return NextResponse.json({ items: await listContacts(user.id, q) });
});

export const POST = apiHandler(async (req) => {
  const user = await requireApiUser(req);
  const v = contactSchema.parse(await req.json());
  return NextResponse.json({ contact: await createContact(user.id, v) }, { status: 201 });
});
