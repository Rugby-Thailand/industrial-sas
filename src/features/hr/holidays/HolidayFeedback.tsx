import type { ReactNode } from "react";

import { ErrorNotice } from "@/components/ui/Notice";

import { WriteFeedback } from "../HrShared";
import type { HrWriteState } from "../useHrWrite";
import type { HolidayWrite } from "./useHolidayWrite";

/** What became of a change; a refusal says why in its own words. */
export function HolidayFeedback({
  write,
  saved = null,
  onSettled,
}: {
  readonly write: HolidayWrite;
  readonly saved?: ReactNode;
  /** After a change with an unknown outcome was sent again. */
  readonly onSettled: (state: HrWriteState<unknown>) => void;
}) {
  if (write.failure !== null) return <ErrorNotice message={write.failure} />;
  return (
    <WriteFeedback
      state={write.state}
      saved={saved}
      onRetry={() => void write.retry().then(onSettled)}
    />
  );
}
