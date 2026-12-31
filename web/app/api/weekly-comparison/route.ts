import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { todayForRequest, requestTz } from "@/lib/request-tz";


const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

interface DayData {
  day: string;
  date: string;
  sessions: number;
  hours: number;
  km: number;
  calories: number;
}

export async function GET() {
  // The calendar date on the device that makes this request, never the database's New York clock.
  const today = await todayForRequest();
  const sql = getDb();

  try {
    const tz = await requestTz();
    const rows = await sql`
      WITH sessions AS (
      SELECT (raw_json->>'start_date_local')::date AS day,
        COALESCE((raw_json->>'moving_time')::float, 0) / 3600.0 AS hours,
        COALESCE((raw_json->>'distance')::float, 0) / 1000.0 AS km
      FROM strava_raw_data WHERE endpoint_name = 'cardio_summary'
      UNION ALL
      SELECT ((raw_json->>'start_time')::timestamptz AT TIME ZONE ${tz})::date AS day,
        GREATEST(0, EXTRACT(EPOCH FROM ((raw_json->>'end_time')::timestamptz - (raw_json->>'start_time')::timestamptz)) / 3600.0),
        0::float
      FROM hevy_raw_data WHERE endpoint_name = 'workout'
    )
      SELECT day AS activity_date, COUNT(*)::int AS sessions, SUM(hours) AS hours, SUM(km) AS km, 0 AS calories
      FROM sessions WHERE day >= DATE_TRUNC('week', ${today}::date) - INTERVAL '7 days' AND day <= ${today}::date
      GROUP BY day ORDER BY day
    `;

    // Build a map of date -> data
    const dataByDate: Record<string, { sessions: number; hours: number; km: number; calories: number }> = {};
    for (const row of rows) {
      const dateStr = typeof row.activity_date === "string"
        ? row.activity_date.slice(0, 10)
        : new Date(row.activity_date).toISOString().slice(0, 10);
      dataByDate[dateStr] = {
        sessions: Number(row.sessions),
        hours: Math.round(Number(row.hours) * 100) / 100,
        km: Math.round(Number(row.km) * 100) / 100,
        calories: Math.round(Number(row.calories)),
      };
    }

    // Compute the start of this week (Monday) and last week (Monday)
    // Using JS date math - DATE_TRUNC('week', ...) in PostgreSQL returns Monday
    const now = new Date(today + "T00:00:00Z");
    // Get current day of week (0=Sun, 1=Mon, ..., 6=Sat)
    const currentDow = now.getUTCDay();
    // Calculate Monday of this week
    const mondayOffset = currentDow === 0 ? 6 : currentDow - 1;
    const thisWeekMonday = new Date(now);
    thisWeekMonday.setUTCDate(now.getUTCDate() - mondayOffset);
    thisWeekMonday.setUTCHours(0, 0, 0, 0);

    const lastWeekMonday = new Date(thisWeekMonday);
    lastWeekMonday.setUTCDate(thisWeekMonday.getUTCDate() - 7);

    // Build 7-day arrays for both weeks
    const thisWeek: DayData[] = [];
    const lastWeek: DayData[] = [];

    for (let i = 0; i < 7; i++) {
      const twDate = new Date(thisWeekMonday);
      twDate.setUTCDate(thisWeekMonday.getUTCDate() + i);
      const twDateStr = twDate.toISOString().slice(0, 10);
      const twData = dataByDate[twDateStr];

      thisWeek.push({
        day: DAY_NAMES[i],
        date: twDateStr,
        sessions: twData?.sessions ?? 0,
        hours: twData?.hours ?? 0,
        km: twData?.km ?? 0,
        calories: twData?.calories ?? 0,
      });

      const lwDate = new Date(lastWeekMonday);
      lwDate.setUTCDate(lastWeekMonday.getUTCDate() + i);
      const lwDateStr = lwDate.toISOString().slice(0, 10);
      const lwData = dataByDate[lwDateStr];

      lastWeek.push({
        day: DAY_NAMES[i],
        date: lwDateStr,
        sessions: lwData?.sessions ?? 0,
        hours: lwData?.hours ?? 0,
        km: lwData?.km ?? 0,
        calories: lwData?.calories ?? 0,
      });
    }

    // Compute totals
    const sum = (arr: DayData[], key: keyof Omit<DayData, "day" | "date">) =>
      arr.reduce((s, d) => s + d[key], 0);

    const totals = {
      this_week: {
        sessions: sum(thisWeek, "sessions"),
        hours: Math.round(sum(thisWeek, "hours") * 10) / 10,
        km: Math.round(sum(thisWeek, "km")),
        calories: Math.round(sum(thisWeek, "calories")),
      },
      last_week: {
        sessions: sum(lastWeek, "sessions"),
        hours: Math.round(sum(lastWeek, "hours") * 10) / 10,
        km: Math.round(sum(lastWeek, "km")),
        calories: Math.round(sum(lastWeek, "calories")),
      },
    };

    return NextResponse.json({
      this_week: thisWeek,
      last_week: lastWeek,
      totals,
    });
  } catch (err) {
    console.error("Error fetching weekly comparison:", err);
    return NextResponse.json(
      { error: "Failed to fetch weekly comparison data" },
      { status: 500 }
    );
  }
}
