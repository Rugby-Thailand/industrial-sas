import { api } from "../../../convex/_generated/api";

import { clientRef } from "./clientRef";

/** Client references for app-wide search, typed by the generated API. */
export const searchRefs = Object.freeze({
  interpretAi: clientRef(api.search.ai.interpret),
});
