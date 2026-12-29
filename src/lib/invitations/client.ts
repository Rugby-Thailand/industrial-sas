import type { InvitationAnswer, InvitationRequest } from "./contract";

/** Ask our own server; only types are shared with it. */
export async function askInvitation(
  body: InvitationRequest,
): Promise<InvitationAnswer> {
  try {
    const response = await fetch("/api/hr/invitations", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      credentials: "same-origin",
      cache: "no-store",
    });
    return (await response.json()) as InvitationAnswer;
  } catch {
    return { ok: false, code: "INVITE_UNSURE" };
  }
}
