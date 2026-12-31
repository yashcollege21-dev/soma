import type { Metadata } from "next";
import { StravaCardioDashboard } from "@/components/strava-cardio-dashboard";

export const metadata: Metadata = { title: "Cardio" };
export const dynamic = "force-dynamic";
export default function ActivitiesPage() { return <StravaCardioDashboard />; }
