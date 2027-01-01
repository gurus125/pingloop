import { NextResponse } from "next/server";
import { apiHandler, requireApiUser } from "@/lib/auth";
import { listMessages } from "@/lib/data/misc";

export const GET = apiHandler(async (req) => {
  const user = await requireApiUser(req);
  const p = new URL(req.url).searchParams;
  const items = await listMessages(user.id, {
    channel: p.get("channel") ?? undefined,
    status: p.get("status") ?? undefined,
    direction: p.get("direction") ?? undefined,
    q: p.get("q") ?? undefined,
    limit: Math.min(200, Number(p.get("limit") ?? 100)),
    before: p.get("before") ? new Date(p.get("before")!) : undefined,
  });
  return NextResponse.json({ items });
});
