import { NextResponse } from "next/server";
import { apiHandler, requireApiUser } from "@/lib/auth";
import { createFollowupSchema } from "@/lib/validation";
import { createFollowup, listFollowups, type FollowupListFilter } from "@/lib/data/followups";

const FILTERS = ["active", "scheduled", "paused", "completed", "attention", "all"];

export const GET = apiHandler(async (req) => {
  const user = await requireApiUser(req);
  const url = new URL(req.url);
  const f = url.searchParams.get("filter") ?? "all";
  const filter = (FILTERS.includes(f) ? f : "all") as FollowupListFilter;
  const items = await listFollowups(user.id, filter, { q: url.searchParams.get("q") ?? undefined });
  return NextResponse.json({ items });
});

export const POST = apiHandler(async (req) => {
  const user = await requireApiUser(req);
  const input = createFollowupSchema.parse(await req.json());
  const followup = await createFollowup(user.id, input);
  return NextResponse.json({ followup }, { status: 201 });
});
