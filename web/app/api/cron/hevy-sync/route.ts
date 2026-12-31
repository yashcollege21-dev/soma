import { NextResponse } from "next/server";
import { HevyClient } from "hevy2garmin";
import { getDb } from "@/lib/db";
import { getHevyApiKey } from "@/lib/hevy-ingest";
import { pullHevyWorkouts } from "@/lib/hevy-deleted";
import { computeHevyLoads } from "@/lib/training-load";
import { computeAndStorePmc } from "@/lib/pmc-stream";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(req: Request): Promise<Response> {
  const secret = process.env.CRON_SECRET;
  if (secret && req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const sql = getDb();
  try {
    const apiKey = await getHevyApiKey(sql);
    if (!apiKey) return NextResponse.json({ error: "Hevy API key not configured" }, { status: 500 });
    const pull = await pullHevyWorkouts(new HevyClient(apiKey), sql);
    const loadsComputed = await computeHevyLoads(sql);
    const pmc = await computeAndStorePmc(sql);
    return NextResponse.json({ ok: true, pull, loadsComputed, pmcDays: pmc.length });
  } catch (e) {
    return NextResponse.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}
