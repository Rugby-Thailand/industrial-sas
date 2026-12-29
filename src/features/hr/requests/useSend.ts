"use client";

import { useRef, useState } from "react";

import { useConvex, useMutation } from "@/lib/convex/react";
import { hrRefs } from "@/lib/convex/hrApi";
import { useHrWrite, type HrWriteState } from "../useHrWrite";
import type { Details, Draft, FormKind } from "./draft";
import type { Fix } from "./fix";
import type { MyRequest } from "./look";
import { leavePayload } from "./payload";

/**
 * Where an unknown answer to a sending is remembered. It names the target
 * only, so a reload finds the request again and never sends it twice.
 */
function intentOf(
  kind: FormKind,
  employeeId: string,
  date: string,
  returned: MyRequest | undefined,
): string {
  if (kind === "LEAVE")
    return returned
      ? `leave-resubmit:${employeeId}:${returned.id}:${returned.version}`
      : `leave-submit:${employeeId}`;
  if (kind === "TIME_FIX")
    return `correction:${employeeId}:${date}:${returned?.id ?? "new"}`;
  return returned
    ? `request-resubmit:${returned.id}`
    : `request-submit:${kind}`;
}

export type Sending = ReturnType<typeof useSend>;

/** Send a request through the command of its kind, once. */
export function useSend({
  kind,
  employeeId,
  draft,
  fix,
  details,
  leaveDays,
  returned,
}: {
  readonly kind: FormKind;
  readonly employeeId: string;
  readonly draft: Draft;
  readonly fix: Fix | null;
  readonly details: Details | null;
  /** What the person saw the leave cost; it may not change unseen. */
  readonly leaveDays: {
    readonly days: number;
    readonly paidDays: number;
  } | null;
  readonly returned: MyRequest | undefined;
}) {
  const client = useConvex();
  const submitLeave = useMutation(hrRefs.submitLeave);
  const resubmitLeave = useMutation(hrRefs.resubmitLeave);
  const submitCorrection = useMutation(hrRefs.submitCorrection);
  const submitRequest = useMutation(hrRefs.submitRequest);
  const resubmitRequest = useMutation(hrRefs.resubmitRequest);
  const write = useHrWrite(
    intentOf(kind, employeeId, draft.from, returned),
    undefined,
    returned?.version,
  );
  const [checking, setChecking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const busy = useRef(false);

  const sendLeave = async (): Promise<HrWriteState<unknown> | null> => {
    const payload = leavePayload(draft);
    const again = returned && {
      leaveRequestId: returned.id,
      expectedVersion: returned.version,
    };
    // The answer binds the sending to exactly these days and this reason.
    const outcome = await client.query(hrRefs.previewLeave, {
      ...payload,
      ...again,
    });
    const checked = outcome.ok ? outcome.value : null;
    if (checked?.ok !== true) {
      setProblem(checked === null ? "ACCESS_DENIED" : checked.code);
      return null;
    }
    if (
      checked.days !== leaveDays?.days ||
      checked.paidDays !== leaveDays.paidDays
    ) {
      setProblem("LEAVE_PREVIEW_STALE");
      return null;
    }
    const expectedPreviewHash = checked.previewHash;
    return await write.submit((requestId) =>
      again
        ? resubmitLeave({
            requestId,
            ...payload,
            ...again,
            expectedPreviewHash,
          })
        : submitLeave({ requestId, ...payload, expectedPreviewHash }),
    );
  };
  const sendOther = async (): Promise<HrWriteState<unknown> | null> => {
    const reason = draft.reason.trim();
    if (kind === "TIME_FIX")
      return fix === null
        ? null
        : await write.submit((requestId) =>
            submitCorrection({
              requestId,
              businessDate: draft.from,
              ...(fix.start ? { start: fix.start } : {}),
              ...(fix.end ? { end: fix.end } : {}),
              reason,
              ...(returned ? { correctionId: returned.id } : {}),
            }),
          );
    if (details === null) return null;
    const fields = {
      details,
      reason,
      ...(draft.files.length === 0
        ? {}
        : { attachmentIds: draft.files.map((file) => file.id) }),
    };
    return await write.submit((requestId) =>
      returned
        ? resubmitRequest({
            requestId,
            id: returned.id,
            expectedVersion: returned.version,
            ...fields,
          })
        : submitRequest({ requestId, ...fields }),
    );
  };
  return {
    write,
    problem,
    /** Asking the server or saving: nothing may change meanwhile. */
    pending: checking || write.pending,
    clear: () => {
      setProblem(null);
      write.reset();
    },
    /** Resolves to the server's answer, null when nothing was saved. */
    send: async (): Promise<unknown> => {
      if (busy.current || write.locked) return null;
      // Convex would hold it back and send it later, with the form locked.
      if (!navigator.onLine) {
        setProblem("OFFLINE");
        return null;
      }
      busy.current = true;
      setProblem(null);
      setChecking(true);
      try {
        const result = await (kind === "LEAVE" ? sendLeave() : sendOther());
        return result?.kind === "SAVED" ? result.value : null;
      } catch {
        setProblem("UNKNOWN");
        return null;
      } finally {
        busy.current = false;
        setChecking(false);
      }
    },
  };
}
