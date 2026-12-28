import { DRIVER_PATH } from "../convex/model/stock/driver";
import { startRouteTrace } from "./lib/observability/sentryTraceBridge";

/**
 * Never on the driver's page: strangers open it on their own phones, with a
 * code in the address, and its phones are slow.
 */
const reports = () =>
  process.env.NEXT_PUBLIC_SENTRY_ENABLED === "1" &&
  !!process.env.NEXT_PUBLIC_SENTRY_DSN &&
  !window.location.pathname.startsWith(`${DRIVER_PATH}/`);

if (reports()) {
  void import("./lib/observability/sentryClient")
    .then((module) => module.initSentryClient())
    .catch(() => {});
}
export function onRouterTransitionStart(url: string) {
  if (reports()) startRouteTrace(url);
}
