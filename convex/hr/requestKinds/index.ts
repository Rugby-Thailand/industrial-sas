import type { HrRequestKind } from "../../model/hr/requests";
import { advance } from "./advance";
import { expense } from "./expense";
import { holidayChange } from "./holidayChange";
import { offsite } from "./offsite";
import { overtime } from "./overtime";
import { shiftChange } from "./shiftChange";
import { shiftSwap } from "./shiftSwap";
import type { RequestKindHandler } from "./types";

/** A kind without a handler is refused with REQUEST_KIND_UNAVAILABLE. */
export const REQUEST_HANDLERS: {
  readonly [K in HrRequestKind]?: RequestKindHandler<K>;
} = {
  OVERTIME: overtime,
  OFFSITE: offsite,
  HOLIDAY_CHANGE: holidayChange,
  SHIFT_CHANGE: shiftChange,
  SHIFT_SWAP: shiftSwap,
  EXPENSE: expense,
  ADVANCE: advance,
};
