import { NextResponse } from "next/server";
import { apiHandler, requireApiUser } from "@/lib/auth";
import { getDashboardStats, getUpcoming } from "@/lib/data/followups";
import { getProfile } from "@/lib/data/misc";

export const GET = apiHandler(async (req) => {
  const user = await requireApiUser(req);
  const profile = await getProfile(user.id);
  const [stats, upcoming] = await Promise.all([getDashboardStats(user.id, profile.timezone), getUpcoming(user.id)]);
  return NextResponse.json({ stats, upcoming });
});
