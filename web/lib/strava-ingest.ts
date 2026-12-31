/** Direct, read-only Strava import. Activity data is never sent to Garmin or Hevy. */
import type { QueryFn } from "./db";

type Env = Record<string, string | undefined>;
type Credentials = { access_token?: string; refresh_token?: string; [key: string]: unknown };
type Raw = Record<string, unknown>;
export const STRAVA_CARDIO_ENDPOINT = "cardio_summary";
export const STRAVA_LOOKBACK_DAYS = 365;
const PAGE_SIZE = 200;
const MAX_PAGES = 20;

const TYPES: Record<string, string> = {
  Run: "running", TrailRun: "running", VirtualRun: "treadmill_running",
  Ride: "cycling", MountainBikeRide: "cycling", GravelRide: "cycling", EBikeRide: "e_bike_fitness",
  EMountainBikeRide: "e_bike_fitness", VirtualRide: "indoor_cycling", Velomobile: "cycling",
  Swim: "swimming", Walk: "walking", Hike: "hiking", Rowing: "indoor_cardio", VirtualRow: "indoor_cardio",
  Elliptical: "indoor_cardio", StairStepper: "indoor_cardio", HighIntensityIntervalTraining: "indoor_cardio",
  NordicSki: "resort_skiing_snowboarding_ws", RollerSki: "other", Handcycle: "cycling",
  InlineSkate: "other", IceSkate: "other", Wheelchair: "other", Snowshoe: "hiking",
  Canoeing: "other", Kayaking: "other", StandUpPaddling: "stand_up_paddleboarding_v2",
};

/** Strength/weight training and unknown sports deliberately stay out of cardio. */
export function cardioType(activity: Raw): string | null {
  const sport = activity.sport_type || activity.type;
  return typeof sport === "string" && Object.hasOwn(TYPES, sport) ? TYPES[sport] : null;
}

export function normalizeCardio(activity: Raw): Raw | null {
  const dashboardType = cardioType(activity);
  const id = activity.id;
  if (!dashboardType || typeof id !== "number" || !Number.isSafeInteger(id) || id <= 0) return null;
  if (typeof activity.start_date !== "string" || !Number.isFinite(Date.parse(activity.start_date))) return null;
  if (typeof activity.start_date_local !== "string" || !Number.isFinite(Date.parse(activity.start_date_local))) return null;
  return { ...activity, dashboard_type: dashboardType };
}

async function getAccessToken(sql: QueryFn, env: Env, fetcher: typeof fetch, now: Date): Promise<string> {
  const rows = await sql`
    SELECT credentials, expires_at FROM platform_credentials WHERE platform = 'strava' AND status = 'active' LIMIT 1
  `;
  if (!rows.length) throw new Error("Strava is not connected. Connect Strava in the dashboard's Connections page.");
  const row = rows[0];
  const credentials = (typeof row.credentials === "string" ? JSON.parse(row.credentials) : row.credentials) as Credentials;
  if (!credentials) throw new Error("Strava needs to be connected again.");
  if (credentials.access_token && new Date(row.expires_at).getTime() > now.getTime() + 120_000) return credentials.access_token;
  if (!credentials.refresh_token || !env.STRAVA_CLIENT_ID || !env.STRAVA_CLIENT_SECRET) {
    throw new Error("Strava session needs refreshing. Configure STRAVA_CLIENT_ID and STRAVA_CLIENT_SECRET in GitHub Actions, then reconnect.");
  }
  const response = await fetcher("https://www.strava.com/api/v3/oauth/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env.STRAVA_CLIENT_ID, client_secret: env.STRAVA_CLIENT_SECRET,
      grant_type: "refresh_token", refresh_token: credentials.refresh_token,
    }),
  });
  if (!response.ok) throw new Error(`Strava token refresh failed (HTTP ${response.status}). Reconnect Strava in Connections.`);
  const refreshed = await response.json() as { access_token?: string; refresh_token?: string; expires_at?: number };
  if (!refreshed.access_token || !refreshed.refresh_token || !Number.isFinite(refreshed.expires_at)) {
    throw new Error("Strava returned an incomplete refreshed session. Reconnect Strava.");
  }
  await sql`
    UPDATE platform_credentials
    SET credentials = ${JSON.stringify({ ...credentials, access_token: refreshed.access_token, refresh_token: refreshed.refresh_token })}::jsonb,
        expires_at = to_timestamp(${refreshed.expires_at})
    WHERE platform = 'strava' AND status = 'active'
  `;
  return refreshed.access_token;
}

/**
 * Read the last year on the first complete run, then revisit the recent activity window. Results are idempotent
 * by Strava activity ID; no activity is created, updated or deleted on any external platform.
 * Rate-limit or auth errors fail just this source, allowing Garmin and Hevy to complete.
 */
export async function runStravaIngest(
  sql: QueryFn, env: Env = process.env, fetcher: typeof fetch = fetch, now = new Date(),
): Promise<{ saved: number; scanned: number; pages: number }> {
  const accessToken = await getAccessToken(sql, env, fetcher, now);
  const after = Math.floor(now.getTime() / 1000) - STRAVA_LOOKBACK_DAYS * 86_400;
  // After the initial backfill, revisit 14 days of activities on each hourly run to stay within API limits.
  const existing = await sql`SELECT 1 FROM app_cache WHERE key = 'strava_cardio_initial_import_v1' LIMIT 1`;
  const since = existing.length ? Math.floor(now.getTime() / 1000) - 14 * 86_400 : after;
  let saved = 0, scanned = 0;
  for (let page = 1; page <= MAX_PAGES; page++) {
    const url = new URL("https://www.strava.com/api/v3/athlete/activities");
    url.searchParams.set("after", String(since));
    url.searchParams.set("before", String(Math.floor(now.getTime() / 1000)));
    url.searchParams.set("page", String(page));
    url.searchParams.set("per_page", String(PAGE_SIZE));
    const response = await fetcher(url, {
      method: "GET", headers: { Authorization: `Bearer ${accessToken}` }, cache: "no-store",
    });
    if (!response.ok) {
      if (response.status === 401 || response.status === 403) throw new Error("Strava access denied. Reconnect with activity read permission.");
      throw new Error(`Strava activity import failed (HTTP ${response.status})`);
    }
    const activities: unknown = await response.json();
    if (!Array.isArray(activities)) throw new Error("Strava returned an unexpected activity response");
    scanned += activities.length;
    for (const raw of activities) {
      if (!raw || typeof raw !== "object") continue;
      const activity = normalizeCardio(raw as Raw);
      if (!activity) continue;
      await sql`
        INSERT INTO strava_raw_data (strava_id, endpoint_name, raw_json, synced_at)
        VALUES (${activity.id}, 'cardio_summary', ${JSON.stringify(activity)}::jsonb, NOW())
        ON CONFLICT (strava_id, endpoint_name) DO UPDATE
          SET raw_json = EXCLUDED.raw_json, synced_at = EXCLUDED.synced_at
      `;
      saved++;
    }
    if (activities.length < PAGE_SIZE) {
      if (!existing.length) await sql`
        INSERT INTO app_cache (key, value, updated_at)
        VALUES ('strava_cardio_initial_import_v1', 'true'::jsonb, NOW())
        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()
      `;
      return { saved, scanned, pages: page };
    }
  }
  throw new Error("Strava import reached its page cap; oldest activities may not have been imported.");
}
