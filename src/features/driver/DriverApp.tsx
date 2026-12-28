"use client";

import { ConvexProvider, ConvexReactClient } from "@/lib/convex/react";
import { currentAppEnvironment } from "@/lib/environment";
import { DriverScreen } from "./DriverScreen";

/** Nobody signs in here, so this client never has a token to send. */
const { convexUrl } = currentAppEnvironment();
const client =
  convexUrl === undefined ? null : new ConvexReactClient(convexUrl);

export function DriverApp() {
  return client ? (
    <ConvexProvider client={client}>
      <DriverScreen />
    </ConvexProvider>
  ) : null;
}
