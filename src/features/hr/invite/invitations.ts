"use client";

import { useLocale } from "next-intl";
import { useState } from "react";
import { flushSync } from "react-dom";

import { usePendingGuard } from "@/components/providers/draftGuard";
import { useHrCan } from "@/components/providers/HrAccessProvider";
import { hrRefs } from "@/lib/convex/hrApi";
import { useQuery } from "@/lib/convex/react";
import { askInvitation } from "@/lib/invitations/client";
import type { InvitationAnswer } from "@/lib/invitations/contract";
import { HR_CODES } from "@/lib/navigation";

import type { InvitationState } from "../../../../convex/model/hr/invitation";
import { answer } from "../person/personData";

/** How one person stands with the app, as the server answers it. */
export interface Invited {
  readonly id: string;
  readonly code: string;
  readonly displayName: string;
  readonly state: InvitationState;
  readonly invitationId?: string;
  readonly email?: string;
  readonly until?: string;
  readonly problem?: string;
}

/** Inviting gives an account and a role, so it takes both rights. */
export function useMayInvite() {
  const people = useHrCan(HR_CODES.peopleManage);
  const roles = useHrCan(HR_CODES.basicRoles);
  return people && roles;
}

/** Undefined while loading, and for whoever may not invite. */
export function useInvited(employeeIds: readonly string[]) {
  const may = useMayInvite();
  const outcome = useQuery(
    hrRefs.invitations,
    may && employeeIds.length > 0 ? { employeeIds: [...employeeIds] } : "skip",
  );
  return {
    outcome,
    loading: may && outcome === undefined,
    people: answer<{ items: readonly Invited[] }>(outcome)?.items,
  };
}

/** Somebody who can be sent an invitation now. */
export const canBeSent = ({ state }: Invited) =>
  state === "NONE" || state === "EXPIRED" || state === "FAILED";

/**
 * Asks our server to send or take back. The list of who is invited is read
 * live beside it, so a lost answer shows there and is safe to send again.
 */
export function useInvitationRequest() {
  const locale = useLocale();
  const [pending, setPending] = useState(false);
  const [refused, setRefused] =
    useState<Extract<InvitationAnswer, { ok: false }>>();
  usePendingGuard(pending);
  const ask = async (body: Parameters<typeof askInvitation>[0]) => {
    setPending(true);
    setRefused(undefined);
    const result = await askInvitation(body);
    // Nothing may still count as pending when the caller closes its form.
    flushSync(() => {
      setPending(false);
      if (!result.ok) setRefused(result);
    });
    return result;
  };
  return {
    pending,
    refused,
    send: (person: Invited, email: string) =>
      ask({
        action: "SEND",
        requestId: crypto.randomUUID(),
        employeeId: person.id,
        email,
        // Only one that may still be out has to be taken back first.
        ...(person.invitationId !== undefined &&
        (person.state === "SENT" || person.state === "SENDING")
          ? { replaces: person.invitationId }
          : {}),
        locale,
      }),
    takeBack: (invitationId: string) =>
      ask({
        action: "TAKE_BACK",
        requestId: crypto.randomUUID(),
        invitationId,
      }),
  };
}
