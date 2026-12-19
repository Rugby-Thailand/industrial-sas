"use client";

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { JOB_SCAN_DRAFTS } from "@/lib/browser/actorDrafts";
import { claimDraft, draftLocksAvailable } from "@/lib/browser/draftLock";
import {
  dropDraftPhotos,
  keepDraftPhoto,
  readDraftPhotos,
} from "@/lib/browser/draftPhotos";
import { Loading, useDraftKey, type useOperation } from "../shared";
import type { PreparedTicketPhoto } from "./prepareJobTicketPhoto";
import {
  decodeDraftPhoto,
  draftPhotoKey,
  keepsLocalPhoto,
  readJobScanDraft,
  removeJobScanDraft,
  resumeTicket,
  writeJobScanDraft,
  type JobScanDraft,
} from "./jobScanDraft";
import type { PickedLocation, TicketDraft } from "./ticketDraft";

/** How long a restore waits for kept photos before going on without them. */
const PHOTO_READ_TIMEOUT_MS = 3_000;

/** A kept photo to hand back to acquisition; `upload` resumes its upload. */
export type RestoredPhoto = {
  readonly key: string;
  readonly photo: PreparedTicketPhoto;
  readonly upload: boolean;
};

export type JobScanDraftSession = {
  /**
   * Where the unsaved batch persists. Absent when it cannot: no signed-in
   * actor or organization, or another tab owns this warehouse's draft.
   */
  readonly key?: string;
  /** The `useOperation` scope of a persisted batch's save request. */
  readonly requestScope?: string;
  /** Another tab of this person holds this warehouse's draft. */
  readonly contended?: true;
  readonly restored?: Omit<JobScanDraft, "tickets"> & {
    readonly tickets: TicketDraft[];
    readonly photos: RestoredPhoto[];
  };
};

type Target = { key: string; organizationId: string; warehouseId: string };

function persisted(
  { key, organizationId, warehouseId }: Target,
  draft: JobScanDraft | undefined,
  photos: ReadonlyMap<string, unknown> = new Map(),
): JobScanDraftSession {
  const session = {
    key,
    requestScope: `fg-job-scan:${organizationId}:${warehouseId}`,
  };
  if (!draft) return session;
  const kept = new Map<string, PreparedTicketPhoto>();
  for (const ticket of draft.tickets) {
    const photo = keepsLocalPhoto(ticket)
      ? decodeDraftPhoto(photos.get(draftPhotoKey(key, ticket.key)))
      : undefined;
    if (photo) kept.set(ticket.key, photo);
  }
  const tickets = draft.tickets.map((ticket) =>
    resumeTicket(ticket, kept.has(ticket.key)),
  );
  return {
    ...session,
    restored: {
      ...draft,
      tickets,
      photos: tickets.flatMap((ticket) => {
        const photo = kept.get(ticket.key);
        return photo
          ? [
              {
                key: ticket.key,
                photo,
                upload: ticket.uploadState === "uploading",
              },
            ]
          : [];
      }),
    },
  };
}

/** A session now, or undefined when it needs a lock or IndexedDB first. */
function resolveNow(target: Target | undefined) {
  if (!target) return {};
  if (draftLocksAvailable()) return undefined;
  const draft = readJobScanDraft(target.key);
  if (draft?.tickets.some(keepsLocalPhoto) && typeof indexedDB !== "undefined")
    return undefined;
  return persisted(target, draft);
}

async function resolveLater(target: Target): Promise<JobScanDraftSession> {
  const draft = readJobScanDraft(target.key);
  const wanted = (draft?.tickets ?? [])
    .filter(keepsLocalPhoto)
    .map((ticket) => draftPhotoKey(target.key, ticket.key));
  let timer: ReturnType<typeof setTimeout> | undefined;
  const photos = await Promise.race([
    readDraftPhotos(wanted),
    new Promise<ReadonlyMap<string, unknown>>((resolve) => {
      timer = setTimeout(() => resolve(new Map()), PHOTO_READ_TIMEOUT_MS);
    }),
  ]);
  clearTimeout(timer);
  return persisted(target, draft, photos);
}

/**
 * Restores this person's unsaved batch for the organization and warehouse
 * before the scan workflow mounts. Renders Loading while it waits for the
 * tab lock or the kept photos; without either it resolves in the first render.
 */
export function JobScanDraftGate({
  warehouseId,
  children,
}: {
  warehouseId: string;
  children: (session: JobScanDraftSession) => ReactNode;
}) {
  const actor = useDraftKey(JOB_SCAN_DRAFTS);
  const organizationId = useWorkspace().organization?.id;
  const target: Target | undefined =
    actor && organizationId
      ? {
          key: `${actor}:${organizationId}:${warehouseId}`,
          organizationId,
          warehouseId,
        }
      : undefined;
  const key = target?.key;
  const [initial] = useState(() => resolveNow(target));
  const [later, setLater] = useState<JobScanDraftSession>();
  useEffect(() => {
    if (initial || !key || !organizationId) return;
    let live = true;
    const claim = claimDraft(key);
    void claim.owned
      .then((owned) =>
        owned
          ? resolveLater({ key, organizationId, warehouseId })
          : { contended: true as const },
      )
      .then((session) => {
        if (live) setLater(session);
      });
    // The lock is held while the workflow is mounted.
    return () => {
      live = false;
      claim.release();
    };
  }, [initial, key, organizationId, warehouseId]);
  const session = initial ?? later;
  return session ? children(session) : <Loading />;
}

type Operation = Pick<
  ReturnType<typeof useOperation>,
  "pendingRequests" | "resumeRequest" | "clearRequests"
>;

/**
 * Stores the batch as it changes and keeps its not-yet-uploaded photos on
 * the device. Once the batch is empty (saved, discarded or never started),
 * the stored draft, its photos and every stored save ID go, so a later
 * identical batch cannot replay an old receipt. Returns the acquisition port
 * that keeps a prepared photo.
 */
export function useJobScanDraftStore({
  session: { key },
  operation,
  location,
  tickets,
  customerId,
}: {
  session: JobScanDraftSession;
  operation: Operation;
  location: PickedLocation | undefined;
  tickets: readonly TicketDraft[];
  customerId: string | undefined;
}) {
  const latest = useRef(operation);
  useLayoutEffect(() => {
    latest.current = operation;
  });
  useEffect(() => {
    if (!key) return;
    if (location && tickets.length) {
      const batch = {
        location,
        tickets,
        ...(customerId ? { customerId } : {}),
      };
      // A refused write must not leave an older batch behind to restore.
      if (!writeJobScanDraft(key, batch)) removeJobScanDraft(key);
      return;
    }
    removeJobScanDraft(key);
    const requests = latest.current;
    for (const [request, id] of Object.entries(
      requests.pendingRequests() ?? {},
    ))
      if (request.startsWith("save:")) requests.resumeRequest(request, id);
    requests.clearRequests();
  }, [key, location, tickets, customerId]);
  const kept = key
    ? tickets
        .filter(keepsLocalPhoto)
        .map((ticket) => draftPhotoKey(key, ticket.key))
        .join("\n")
    : "";
  useEffect(() => {
    if (key)
      void dropDraftPhotos(
        draftPhotoKey(key, ""),
        new Set(kept.split("\n").filter(Boolean)),
      );
  }, [key, kept]);
  return (ticketKey: string, photo: PreparedTicketPhoto) => {
    if (key) void keepDraftPhoto(draftPhotoKey(key, ticketKey), photo);
  };
}

/** A restored batch reopens on its ticket step, after its location choice. */
export function useResumeTicketStep(
  { restored }: JobScanDraftSession,
  step: { readonly active: boolean; readonly enter: () => void },
) {
  const resumed = useRef(false);
  useLayoutEffect(() => {
    if (resumed.current) return;
    resumed.current = true;
    // A reload keeps the step's history entry; a new tab enters it.
    if (restored && !step.active) step.enter();
  });
}
