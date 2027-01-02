"use client";

import { JobsScreen } from "./JobsScreen";
import { LinkedWarehouse } from "./LinkedWarehouse";

/** The jobs page. A link can name a job of another warehouse. */
export function JobsPage() {
  return (
    <LinkedWarehouse>
      <JobsScreen />
    </LinkedWarehouse>
  );
}
