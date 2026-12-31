import { NextResponse } from "next/server";

/** This personal fork is read-only by default. Old manually invoked endpoints are opt-in only. */
export function outboundSyncEnabled(env = process.env): boolean {
  return env.SOMA_ENABLE_OUTBOUND_SYNC?.trim() === "true";
}

export function outboundSyncBlocked(): NextResponse | null {
  return outboundSyncEnabled() ? null : NextResponse.json(
    { error: "Outbound synchronization is disabled. Garmin, Hevy and Strava are independent data sources." },
    { status: 403 },
  );
}
