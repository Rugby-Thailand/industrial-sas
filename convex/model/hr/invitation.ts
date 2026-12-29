/** Rules of an invitation to the app, shared by the server, the route and the page. */

/** An invitation can be used this long; Clerk ends it then by itself. */
export const INVITATION_DAYS = 30;
/** People asked about or invited together. */
export const MOST_INVITED = 50;
/** The one field an invitation carries through Clerk and back. */
export const INVITATION_METADATA_KEY = "employeeInvitation";

/**
 * SENDING: kept here, not confirmed by Clerk yet. SENT: Clerk mailed it.
 * JOINED: they came in and are linked. UNLINKED: they came in, and `problem`
 * says why the account was not linked.
 */
export const INVITATION_STATUSES = [
  "SENDING",
  "SENT",
  "FAILED",
  "TAKEN_BACK",
  "JOINED",
  "UNLINKED",
] as const;
export type InvitationStatus = (typeof INVITATION_STATUSES)[number];

/** How one person stands with the app. */
export type InvitationState =
  /** An account is linked. */
  | "ACCOUNT"
  /** Not employed now, so nobody invites them. */
  | "LEFT"
  | "NONE"
  | "SENDING"
  | "SENT"
  | "EXPIRED"
  | "FAILED"
  | "UNLINKED";

/** It can still bring somebody in. */
export const isOpen = (
  row: { readonly status: InvitationStatus; readonly expiresAt: number },
  now: number,
) => (row.status === "SENDING" || row.status === "SENT") && now < row.expiresAt;

/** Days an address is kept after its invitation ran out or failed. */
export const ADDRESS_DAYS = 7;

/** Nobody needs the address any more, not even to send it again. */
export const addressIsOver = (
  row: {
    readonly status: InvitationStatus;
    readonly expiresAt: number;
    readonly updatedAt: number;
  },
  now: number,
) =>
  !isOpen(row, now) &&
  now >=
    (row.status === "SENDING" || row.status === "SENT"
      ? row.expiresAt
      : row.updatedAt) +
      ADDRESS_DAYS * 86_400_000;

const EMAIL =
  /^[^\s@<>(),;:"[\]\\]+@[^\s@<>(),;:"[\]\\]+\.[^\s@.<>(),;:"[\]\\]{2,}$/u;
/** The address as Clerk keeps it, or null when it is none. */
export function invitationEmail(value: string): string | null {
  const email = value.trim().toLowerCase();
  return email.length <= 254 && EMAIL.test(email) ? email : null;
}
