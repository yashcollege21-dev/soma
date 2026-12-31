import { describe, expect, it, vi } from "vitest";
import { cardioType, normalizeCardio, runStravaIngest } from "./strava-ingest";
import type { QueryFn } from "./db";

const activity = { id: 123, sport_type: "Run", start_date: "2026-12-25T18:00:00Z", start_date_local: "2026-12-25T10:00:00Z", distance: 5000 };
const now = new Date("2026-12-30T20:00:00Z");

describe("read-only Strava import", () => {
  it("accepts cardio but excludes strength activities", () => {
    expect(cardioType(activity)).toBe("running");
    expect(cardioType({ sport_type: "WeightTraining" })).toBeNull();
    expect(normalizeCardio({ ...activity, sport_type: "WeightTraining" })).toBeNull();
    expect(normalizeCardio({ ...activity, id: "123" })).toBeNull();
  });
  it("only makes read requests for activities and upserts cardio locally", async () => {
    const sql = vi.fn(async (strings: TemplateStringsArray, ..._params: unknown[]) => {
      const q = strings.join("?");
      if (q.includes("SELECT credentials")) return [{ credentials: { access_token: "test" }, expires_at: "2027-01-01T00:00:00Z" }];
      return [];
    }) as unknown as QueryFn;
    const fetcher = vi.fn(async () => Response.json([activity, { ...activity, id: 124, sport_type: "WeightTraining" }])) as unknown as typeof fetch;
    expect(await runStravaIngest(sql, {}, fetcher, now)).toEqual({ saved: 1, scanned: 2, pages: 1 });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledWith(expect.any(URL), expect.objectContaining({ method: "GET" }));
    const calls = vi.mocked(sql).mock.calls;
    expect(calls.filter(call => call[0].join("?").includes("INSERT INTO strava_raw_data"))).toHaveLength(1);
    expect(calls.some(call => call[0].join("?").includes("strava_cardio_initial_import_v1"))).toBe(true);
  });
  it("fails clearly before making requests if Strava is disconnected", async () => {
    const sql = vi.fn(async () => []) as unknown as QueryFn;
    const fetcher = vi.fn() as unknown as typeof fetch;
    await expect(runStravaIngest(sql, {}, fetcher, now)).rejects.toThrow("not connected");
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("refreshes an expired session and persists the rotated refresh token", async () => {
    const sql = vi.fn(async (strings: TemplateStringsArray, ..._params: unknown[]) => {
      if (strings.join("?").includes("SELECT credentials")) return [{ credentials: { access_token: "old", refresh_token: "refresh" }, expires_at: "2026-12-29T00:00:00Z" }];
      return [];
    }) as unknown as QueryFn;
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ access_token: "new", refresh_token: "rotated", expires_at: 1800000000 })).mockResolvedValueOnce(Response.json([])) as unknown as typeof fetch;
    await runStravaIngest(sql, { STRAVA_CLIENT_ID: "id", STRAVA_CLIENT_SECRET: "secret" }, fetcher, now);
    const writes = vi.mocked(sql).mock.calls.filter(c => c[0].join("?").includes("UPDATE platform_credentials"));
    expect(writes[0][1]).toContain("rotated");
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});
