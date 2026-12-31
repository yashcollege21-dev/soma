import type { Metadata } from "next";
import { StravaCardioDashboard } from "@/components/strava-cardio-dashboard";

export const metadata: Metadata = { title: "Running" };
export const dynamic = "force-dynamic";
export default function RunningPage() { return <StravaCardioDashboard runsOnly />; }
