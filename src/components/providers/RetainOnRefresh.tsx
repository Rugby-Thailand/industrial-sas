"use client";

import { Suspense, useState, type ReactNode } from "react";

function VerifiedContent({
  waiting,
  children,
}: {
  waiting: boolean;
  children: ReactNode;
}) {
  // The next verified parent render releases this boundary. The promise is
  // local so an abandoned route has no global listener or retained draft.
  const [pending] = useState(() => new Promise<void>(() => {}));
  if (waiting) throw pending;
  return children;
}

/** Preserve a previously mounted editor while showing only its recovery UI. */
export function RetainOnRefresh({
  waiting,
  fallback,
  children,
}: {
  waiting: boolean;
  fallback: ReactNode;
  children: ReactNode;
}) {
  const [opened, setOpened] = useState(false);
  if (!waiting && !opened) setOpened(true);
  // Initial pending reads have no draft and must not suspend server rendering.
  if (waiting && !opened) return fallback;
  return (
    <Suspense fallback={fallback}>
      <VerifiedContent waiting={waiting}>{children}</VerifiedContent>
    </Suspense>
  );
}
