import { NextResponse } from "next/server";
import { apiHandler, requireApiUser } from "@/lib/auth";
import { profileSchema } from "@/lib/validation";
import { getProfile, updateProfile } from "@/lib/data/misc";

export const GET = apiHandler(async (req) => {
  const user = await requireApiUser(req);
  return NextResponse.json({ profile: await getProfile(user.id), email: user.email });
});

export const PUT = apiHandler(async (req) => {
  const user = await requireApiUser(req);
  const v = profileSchema.parse(await req.json());
  return NextResponse.json({ profile: await updateProfile(user.id, v) });
});
