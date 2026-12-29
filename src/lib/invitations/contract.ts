/** What the page and our own invitation route say to each other. */
import { routing } from "@/i18n/routing";

export type InvitationRequest =
  | {
      readonly action: "SEND";
      readonly requestId: string;
      readonly employeeId: string;
      readonly email: string;
      /** The earlier invitation this one is sent instead of. */
      readonly replaces?: string;
      readonly locale: string;
    }
  | {
      readonly action: "TAKE_BACK";
      readonly requestId: string;
      readonly invitationId: string;
    };

export type InvitationAnswer =
  | { readonly ok: true }
  | { readonly ok: false; readonly code: string; readonly field?: string };

const text = (value: unknown, most: number): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= most;

/** The request with declared fields only, or null for anything else. */
export function parseInvitationRequest(
  value: unknown,
): InvitationRequest | null {
  if (typeof value !== "object" || value === null) return null;
  const body = value as Record<string, unknown>;
  const { requestId } = body;
  // The server adds a letter for each of its own steps.
  if (typeof requestId !== "string" || !/^[\w-]{8,60}$/u.test(requestId))
    return null;
  if (body.action === "TAKE_BACK")
    return text(body.invitationId, 64)
      ? { action: "TAKE_BACK", requestId, invitationId: body.invitationId }
      : null;
  if (
    body.action !== "SEND" ||
    !text(body.employeeId, 64) ||
    !text(body.email, 320) ||
    (body.replaces !== undefined && !text(body.replaces, 64)) ||
    !routing.locales.some((locale) => locale === body.locale)
  )
    return null;
  return {
    action: "SEND",
    requestId,
    employeeId: body.employeeId,
    email: body.email,
    ...(body.replaces === undefined ? {} : { replaces: body.replaces }),
    locale: body.locale as string,
  };
}
