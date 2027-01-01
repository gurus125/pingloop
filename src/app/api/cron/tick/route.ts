import { NextResponse } from "next/server";
import { env } from "@/lib/env";
import { safeEqual } from "@/lib/crypto";
import { sweep } from "@/lib/engine/core";

// Fallback scheduler for hosts without a long-running worker (e.g. Vercel Cron,
// GitHub Actions, any uptime pinger). Processes due work inline.
// Auth: "Authorization: Bearer <CRON_SECRET>" or ?secret=<CRON_SECRET>.
export const maxDuration = 60;

async function handle(req: Request) {
  const secret = env.cronSecret;
  if (!secret) return NextResponse.json({ error: "CRON_SECRET is not configured" }, { status: 503 });
  const header = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  const query = new URL(req.url).searchParams.get("secret") ?? "";
  if (!safeEqual(header, secret) && !safeEqual(query, secret)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const result = await sweep({ inline: true, limit: 25 });
  return NextResponse.json({ ok: true, ...result });
}

export const GET = handle;
export const POST = handle;
