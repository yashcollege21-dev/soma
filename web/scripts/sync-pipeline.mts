/**
 * Read-only personal dashboard: Garmin health, Hevy lifting, Strava cardio.
 * Each source runs independently. Never send, merge, or modify external activities.
 */
import { HevyClient } from "hevy2garmin";
import { getDb, type QueryFn } from "../lib/db";
import { runGarminIngest } from "../lib/garmin-ingest";
import { getHevyApiKey } from "../lib/hevy-ingest";
import { pullHevyWorkouts } from "../lib/hevy-deleted";
import { runStravaIngest } from "../lib/strava-ingest";
import { computeHevyLoads } from "../lib/training-load";
import { computeAndStorePmc } from "../lib/pmc-stream";
import { drainCaptures, reviveStalled } from "../lib/meal-worker";
import { closePastDays } from "../lib/close-day";
import { todayLocal } from "../lib/live-plan";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) { console.error("[sync] DATABASE_URL not set"); process.exit(1); }
const sql: QueryFn = getDb();
const startedAt = new Date();
const failures: string[] = [];
let stepsRun = 0;
let recordsTouched = 0;

async function step(name: string, fn: () => Promise<number>): Promise<void> {
  stepsRun++;
  try {
    const count = await fn();
    recordsTouched += count;
    console.log(`[sync] ${name} OK: ${count} records`);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    failures.push(`${name}: ${message}`);
    console.error(`[sync] ${name} FAILED: ${message}`);
  }
}

await step("garmin-ingest", async () => {
  const result = await runGarminIngest(databaseUrl, sql);
  if (result.rateLimited) throw new Error("Garmin rate limited the health import; retry later.");
  return result.recordsSaved;
});
await step("hevy", async () => {
  const apiKey = await getHevyApiKey(sql);
  if (!apiKey) throw new Error("Hevy API key not configured");
  const pull = await pullHevyWorkouts(new HevyClient(apiKey), sql);
  await computeHevyLoads(sql);
  await computeAndStorePmc(sql);
  return pull.saved;
});
await step("strava-ingest", async () => (await runStravaIngest(sql)).saved);

// These are local database operations, not app-to-app transfers.
await step("meal-captures", async () => {
  await reviveStalled(sql);
  await drainCaptures(sql, 10);
  return 0;
});
await step("close-past-days", async () => {
  await closePastDays(sql, todayLocal());
  return 0;
});

const status = failures.length === 0 ? "success" : failures.length === stepsRun ? "failed" : "partial";
try {
  await sql`
    INSERT INTO sync_log (sync_type, status, records_synced, error_message, started_at, completed_at)
    VALUES ('full_pipeline', ${status}, ${recordsTouched}, ${failures.join("; ").slice(0, 2000) || null}, ${startedAt.toISOString()}, NOW())
  `;
  console.log(`[sync] run recorded: ${status}, ${recordsTouched} records`);
} catch (e) {
  console.error("[sync] could not record the run:", e instanceof Error ? e.message : String(e));
  process.exitCode = 1;
}
// Keep every import independent, but never paint a partially failed run green in GitHub.
if (failures.length) process.exitCode = 1;
