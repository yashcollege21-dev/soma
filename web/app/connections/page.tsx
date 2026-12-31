import type { Metadata } from "next";
import { Watch, Dumbbell, Bike, CheckCircle2, CircleAlert } from "lucide-react";
import { getDb } from "@/lib/db";
import { Card, CardHeader, CardContent, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ConnectionActions } from "@/components/connection-actions";
import { LocalTime } from "@/components/local-time";
import { SessionCard } from "@/components/session-card";

export const metadata: Metadata = { title: "Connections" };
export const dynamic = "force-dynamic";
const sources = [
  { platform: "garmin", name: "Garmin Connect", role: "Sleep and steps · daily health", icon: Watch, type: "sync-service" as const },
  { platform: "hevy", name: "Hevy", role: "Lifts and workout history", icon: Dumbbell, type: "sync-service" as const },
  { platform: "strava", name: "Strava", role: "Cardio activities", icon: Bike, type: "oauth" as const },
];

export default async function ConnectionsPage() {
  const sql = getDb();
  const [credentials, imports, runs] = await Promise.all([
    sql`SELECT platform, status, connected_at, expires_at FROM platform_credentials WHERE platform IN ('garmin_tokens', 'hevy', 'strava')`,
    sql`
      SELECT 'garmin' AS platform, COUNT(*)::int AS records, MAX(synced_at) AS last_sync FROM garmin_raw_data
      UNION ALL SELECT 'hevy', COUNT(*)::int, MAX(synced_at) FROM hevy_raw_data WHERE endpoint_name = 'workout'
      UNION ALL SELECT 'strava', COUNT(*)::int, MAX(synced_at) FROM strava_raw_data WHERE endpoint_name = 'cardio_summary'
    `,
    sql`SELECT status, started_at, error_message, records_synced FROM sync_log WHERE sync_type = 'full_pipeline' ORDER BY started_at DESC LIMIT 10`,
  ]);
  const latest = runs[0];
  const sourceErrors = String(latest?.error_message ?? "");
  return (
    <main className="container mx-auto px-3 sm:px-6 py-4 sm:py-8 max-w-5xl space-y-6">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Connections</h1>
        <p className="text-muted-foreground mt-1">Three independent sources. Data only flows into your dashboard.</p>
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        {sources.map(({ platform, name, role, icon: Icon, type }) => {
          const stored = credentials.find((r) => r.platform === (platform === "garmin" ? "garmin_tokens" : platform));
          const data = imports.find((r) => r.platform === platform);
          const configured = platform === "hevy" ? Number(data?.records ?? 0) > 0 || stored?.status === "active" : stored?.status === "active";
          const failed = sourceErrors.includes(platform === "hevy" ? "hevy:" : `${platform}-ingest:`);
          return (
            <Card key={platform}>
              <CardHeader>
                <div className="flex items-center gap-2"><Icon className="w-5 h-5 text-muted-foreground" /><CardTitle className="text-[1rem]">{name}</CardTitle></div>
                <p className="text-xs text-muted-foreground">{role}</p>
              </CardHeader>
              <CardContent className="space-y-3">
                <Badge variant="outline" className={failed ? "text-amber-500" : configured ? "text-green-500" : "text-muted-foreground"}>
                  {failed ? <CircleAlert className="w-3 h-3 mr-1" /> : configured ? <CheckCircle2 className="w-3 h-3 mr-1" /> : null}
                  {failed ? "Needs attention" : configured ? "Connected" : "Not connected"}
                </Badge>
                <p className="text-sm">{Number(data?.records ?? 0).toLocaleString("en-US")} imported records</p>
                <p className="text-xs text-muted-foreground">{data?.last_sync ? <>Last import: <LocalTime at={String(data.last_sync)} /></> : "No data imported yet"}</p>
                <ConnectionActions platform={platform} isConnected={configured || (platform === "garmin" && failed)} connectionType={type} />
                {platform === "strava" && configured && <a className="block text-xs text-primary underline" href="/api/strava/auth">Reconnect with read-only access</a>}
                {failed && platform === "garmin" && <p className="text-xs text-amber-500">Sign in again if Garmin requests fresh authentication, then run Sync Health Data.</p>}
              </CardContent>
            </Card>
          );
        })}
      </div>
      <Card><CardHeader><CardTitle className="text-[1rem]">Import activity</CardTitle></CardHeader><CardContent className="space-y-4">
        <p className="text-sm text-muted-foreground">GitHub Actions imports each source hourly. No workouts, routines, photos or weigh-ins are forwarded between apps.</p>
        <a href="https://github.com/yashcollege21-dev/soma/actions/workflows/sync.yml" target="_blank" rel="noreferrer" className="text-sm text-primary underline">Open Sync Health Data in GitHub</a>
        {runs.length === 0 ? <p className="text-sm text-muted-foreground">No imports recorded.</p> : runs.map((r, index) =>
          <div key={index} className="border-t border-border pt-3">
            <div className="flex justify-between text-sm"><span><LocalTime at={String(r.started_at)} /></span><Badge variant="outline">{String(r.status)}</Badge></div>
            <p className="text-xs text-muted-foreground mt-1">{Number(r.records_synced ?? 0).toLocaleString("en-US")} records imported</p>
            {r.error_message && <p className="text-xs mt-1 text-amber-500 break-words">{String(r.error_message)}</p>}
          </div>
        )}
      </CardContent></Card>
      {process.env.DEMO_MODE?.trim() !== "true" && <SessionCard />}
    </main>
  );
}
