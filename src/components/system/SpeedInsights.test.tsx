import { render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const vercel = vi.hoisted(() => ({ props: [] as Record<string, unknown>[] }));
vi.mock("@vercel/speed-insights/react", () => ({
  SpeedInsights: (props: Record<string, unknown>) => {
    vercel.props.push(props);
    return null;
  },
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/th/dashboard" }));

import { SpeedInsights } from "./SpeedInsights";

afterEach(() => {
  vi.unstubAllEnvs();
  vercel.props = [];
});

it("samples a quarter of page views through the same-origin relay", () => {
  vi.stubEnv("NEXT_PUBLIC_SPEED_INSIGHTS_ENABLED", "1");
  render(<SpeedInsights />);
  expect(vercel.props.at(-1)).toMatchObject({
    sampleRate: 0.25,
    endpoint: "/api/observability/speed-insights",
  });
});

it("stays off unless enabled", () => {
  render(<SpeedInsights />);
  expect(vercel.props).toEqual([]);
});
