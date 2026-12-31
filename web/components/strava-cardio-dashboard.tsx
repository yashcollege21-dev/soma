import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getDb } from "@/lib/db";

export async function StravaCardioDashboard({ runsOnly = false }: { runsOnly?: boolean }) {
  const sql = getDb();
  const [summary, history, monthly] = await Promise.all([
    sql`
      SELECT COUNT(*)::int AS sessions, COALESCE(SUM((raw_json->>'distance')::float), 0) / 1609.344 AS miles,
             COALESCE(SUM((raw_json->>'moving_time')::float), 0) / 3600 AS hours
      FROM strava_raw_data WHERE endpoint_name = 'cardio_summary'
        AND (${!runsOnly} OR raw_json->>'dashboard_type' IN ('running', 'treadmill_running'))
    `,
    sql`
      SELECT strava_id::text AS id, raw_json FROM strava_raw_data WHERE endpoint_name = 'cardio_summary'
        AND (${!runsOnly} OR raw_json->>'dashboard_type' IN ('running', 'treadmill_running'))
      ORDER BY raw_json->>'start_date' DESC LIMIT 100
    `,
    sql`
      SELECT LEFT(raw_json->>'start_date_local', 7) AS month, COUNT(*)::int AS sessions,
             COALESCE(SUM((raw_json->>'distance')::float), 0) / 1609.344 AS miles
      FROM strava_raw_data WHERE endpoint_name = 'cardio_summary'
        AND (${!runsOnly} OR raw_json->>'dashboard_type' IN ('running', 'treadmill_running'))
      GROUP BY month ORDER BY month DESC LIMIT 12
    `,
  ]);
  const stats = summary[0] ?? {};
  const numeric = (value: unknown) => Number(value ?? 0);
  const duration = (s: unknown) => {
    const mins = Math.round(numeric(s) / 60);
    return mins >= 60 ? `${Math.floor(mins / 60)}h ${mins % 60}m` : `${mins}m`;
  };
  const maxMiles = Math.max(1, ...monthly.map((m) => numeric(m.miles)));
  return (
    <main className="container mx-auto px-3 sm:px-6 py-4 sm:py-8 max-w-7xl space-y-6">
      <div><h1 className="text-3xl font-bold tracking-tight">{runsOnly ? "Running" : "Cardio"}</h1>
        <p className="text-muted-foreground text-sm mt-1">Read-only activity history from Strava.</p></div>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {[["Sessions", numeric(stats.sessions).toLocaleString("en-US")], ["Distance", `${numeric(stats.miles).toFixed(1)} mi`], ["Moving time", `${numeric(stats.hours).toFixed(1)} hrs`]].map(([title, value]) =>
          <Card key={title}><CardHeader className="pb-2"><CardTitle className="text-sm text-muted-foreground font-medium">{title}</CardTitle></CardHeader><CardContent><div className="text-2xl font-semibold">{value}</div></CardContent></Card>)}
      </div>
      {history.length === 0 ? <Card><CardContent className="py-8 text-center"><p>No Strava cardio activities imported yet.</p><a className="text-primary underline text-sm" href="/connections">Connect Strava and run a sync.</a></CardContent></Card> : <>
        <Card><CardHeader><CardTitle className="text-[1rem]">Monthly distance</CardTitle></CardHeader><CardContent className="space-y-3">
          {monthly.slice().reverse().map((m) => <div key={String(m.month)} className="flex gap-3 items-center text-xs">
            <span className="w-16 shrink-0">{String(m.month)}</span><div className="flex-1 h-3 bg-muted rounded-full overflow-hidden"><div className="h-full bg-primary rounded-full" style={{ width: `${100 * numeric(m.miles) / maxMiles}%` }} /></div><span className="w-20 text-right">{numeric(m.miles).toFixed(1)} mi</span>
          </div>)}
        </CardContent></Card>
        <Card><CardHeader><CardTitle className="text-[1rem]">Recent activities</CardTitle></CardHeader><CardContent className="overflow-x-auto"><table className="w-full text-sm text-left"><thead className="text-muted-foreground"><tr><th className="py-2">Activity</th><th>Date</th><th className="text-right">Distance</th><th className="text-right">Moving time</th></tr></thead><tbody>
          {history.map((row) => {
            const a = (typeof row.raw_json === "string" ? JSON.parse(row.raw_json) : row.raw_json) ?? {};
            return <tr key={String(row.id)} className="border-t border-border"><td className="py-3 pr-3"><a className="font-medium hover:underline" href={`https://www.strava.com/activities/${encodeURIComponent(String(row.id))}`} target="_blank" rel="noreferrer">{String(a.name ?? "Cardio")}</a><p className="text-xs text-muted-foreground">{String(a.sport_type ?? a.type ?? "")}</p></td><td>{String(a.start_date_local ?? a.start_date ?? "").slice(0, 10)}</td><td className="text-right">{(numeric(a.distance) / 1609.344).toFixed(2)} mi</td><td className="text-right">{duration(a.moving_time)}</td></tr>;
          })}
        </tbody></table></CardContent></Card>
      </>}
    </main>
  );
}
