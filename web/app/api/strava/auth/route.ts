import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";


export async function GET() {
  const clientId = process.env.STRAVA_CLIENT_ID;
  if (!clientId) {
    return NextResponse.json(
      { error: "STRAVA_CLIENT_ID not configured" },
      { status: 500 }
    );
  }

  const redirectUri = `${process.env.NEXT_PUBLIC_BASE_URL || "http://localhost:3000"}/api/strava/callback`;
  const scope = "activity:read_all";

  const url = new URL("https://www.strava.com/oauth/authorize");
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("scope", scope);
  url.searchParams.set("approval_prompt", "force");

  const state = randomBytes(32).toString("hex");
  url.searchParams.set("state", state);
  const response = NextResponse.redirect(url.toString());
  response.cookies.set("strava_oauth_state", state, {
    httpOnly: true, secure: redirectUri.startsWith("https://"), sameSite: "lax", path: "/api/strava/callback", maxAge: 600,
  });
  return response;
}
