import { startRouteTrace } from "./lib/observability/sentryTraceBridge";
import { isPublicPage } from "./lib/publicPages";

/**
 * Never on the pages that strangers open on their own phones, with a code in
 * the address.
 */
const reports = () =>
  process.env.NEXT_PUBLIC_SENTRY_ENABLED === "1" &&
  !!process.env.NEXT_PUBLIC_SENTRY_DSN &&
  !isPublicPage(window.location.pathname);

if (reports()) {
  void import("./lib/observability/sentryClient")
    .then((module) => module.initSentryClient())
    .catch(() => {});
}
export function onRouterTransitionStart(url: string) {
  if (reports()) startRouteTrace(url);
}
