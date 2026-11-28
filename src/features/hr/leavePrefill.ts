import type { LeavePrefill } from "./assistantRoutes";

type Grant = {
  readonly id: string;
  readonly identity: string;
  readonly locale: string;
  readonly values: LeavePrefill;
  readonly lineHandoffId?: string;
  readonly expiresAt: number;
};

const TTL = 30_000;
let grant: Grant | undefined;

/** Only a user-initiated navigation in the current JS session can mint a grant. */
export function issueLeaveGrant(
  identity: string,
  locale: string,
  values: LeavePrefill,
  lineHandoffId?: string,
): string {
  const id = crypto.randomUUID();
  grant = {
    id,
    identity,
    locale,
    values,
    expiresAt: Date.now() + TTL,
    ...(lineHandoffId ? { lineHandoffId } : {}),
  };
  return id;
}

export function takeLeaveGrant(
  id: string,
  identity: string,
  locale: string,
): Pick<Grant, "values" | "lineHandoffId"> | undefined {
  if (grant?.id !== id) return undefined;
  const candidate = grant;
  grant = undefined;
  if (
    candidate.identity !== identity ||
    candidate.locale !== locale ||
    candidate.expiresAt <= Date.now()
  )
    return undefined;
  return {
    values: candidate.values,
    ...(candidate.lineHandoffId
      ? { lineHandoffId: candidate.lineHandoffId }
      : {}),
  };
}

export function clearLeaveGrantExcept(identity?: string) {
  if (!identity || grant?.identity !== identity) grant = undefined;
}
