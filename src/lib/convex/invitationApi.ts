import { api } from "../../../convex/_generated/api";

import { clientRef } from "./clientRef";

/** Called by our own invitation route, with the reader's session. */
export const invitationRefs = Object.freeze({
  begin: clientRef(api.hr.invitations.begin),
  open: clientRef(api.hr.invitations.open),
  settle: clientRef(api.hr.invitations.settle),
});
