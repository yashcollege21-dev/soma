import { NextResponse } from "next/server";

export const runtime = "nodejs";

export async function POST() {
  return NextResponse.json({ started: false, error: "App-to-app forwarding is disabled. Record cardio directly in Strava." }, { status: 403 });
}
