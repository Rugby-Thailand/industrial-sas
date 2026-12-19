import type { HrRequestKind } from "../../model/hr/requests";
import type { RequestKindHandler } from "./types";

/** A kind without a handler is refused with REQUEST_KIND_UNAVAILABLE. */
export const REQUEST_HANDLERS: {
  readonly [K in HrRequestKind]?: RequestKindHandler<K>;
} = {};
