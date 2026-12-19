"use client";
import { SpeedInsights as VercelSpeedInsights } from "@vercel/speed-insights/react";
import { usePathname } from "next/navigation";
import {
  beforeSpeedInsightsSend,
  telemetryPath,
} from "@/lib/observability/speedInsights";

/** A quarter of page views report vitals: enough to read the trend, and it
 * keeps the relay's function calls and Vercel's event quota low. */
const SPEED_INSIGHTS_SAMPLE_RATE = 0.25;

export function SpeedInsights() {
  const pathname = usePathname();
  return process.env.NEXT_PUBLIC_SPEED_INSIGHTS_ENABLED === "1" ? (
    <VercelSpeedInsights
      sampleRate={SPEED_INSIGHTS_SAMPLE_RATE}
      route={telemetryPath(pathname ?? "/")}
      beforeSend={beforeSpeedInsightsSend}
      endpoint="/api/observability/speed-insights"
      scriptSrc="/_vercel/speed-insights/script.js"
      debug={false}
    />
  ) : null;
}
