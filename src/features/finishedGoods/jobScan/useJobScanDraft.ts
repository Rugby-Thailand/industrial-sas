"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { useDraftKey } from "@/hooks/useDraftKey";
import { sessionPreferences } from "@/lib/browser/storage";
import { fgRefs } from "@/lib/convex/finishedGoodsApi";
import { writeFailure } from "@/lib/convex/mutationOutcome";
import {
  DETAIL_FIELDS,
  REQUIRED_FIELDS,
  newTicket,
  type PickedLocation,
  type TicketDraft,
} from "./ticketDraft";

const FIELDS = [...REQUIRED_FIELDS, ...DETAIL_FIELDS];
const SAVE_DELAY_MS = 1000;

type DraftTicket = {
  key: string;
  source: TicketDraft["source"];
  storageFormat?: NonNullable<TicketDraft["storageFormat"]>;
  values: Record<string, string>;
  needsPhoto?: true;
};

/** Text only: previews, photos, assets and AI output never leave the tab. */
export function toDraftTicket(ticket: TicketDraft): DraftTicket {
  const values: Record<string, string> = {};
  for (const field of FIELDS) {
    const value = ticket.values[field];
    if (value?.trim()) values[field] = value.slice(0, 500);
  }
  return {
    key: ticket.key,
    source: ticket.source,
    ...(ticket.storageFormat ? { storageFormat: ticket.storageFormat } : {}),
    values,
    ...(ticket.previewUrl ||
    ticket.imageUrl ||
    ticket.imageAssetId ||
    ticket.notice === "photoReselect"
      ? { needsPhoto: true as const }
      : {}),
  };
}

export function fromDraftTicket(saved: DraftTicket): TicketDraft {
  const values: TicketDraft["values"] = {};
  for (const field of FIELDS)
    if (typeof saved.values[field] === "string")
      values[field] = saved.values[field];
  const ticket = { ...newTicket(saved.source, values), key: saved.key };
  if (saved.storageFormat) ticket.storageFormat = saved.storageFormat;
  if (saved.needsPhoto) ticket.notice = "photoReselect";
  return ticket;
}

function readLocation(encoded: string | undefined): PickedLocation | undefined {
  if (!encoded) return undefined;
  try {
    const value = JSON.parse(encoded) as unknown;
    return value &&
      typeof value === "object" &&
      typeof (value as { text?: unknown }).text === "string"
      ? (value as PickedLocation)
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * A pending departure discard: the draft's random generation token, the
 * observed version and this tab's random token. Never ticket content.
 */
type DiscardIntent = {
  generation: string;
  version: number;
  tabId: string;
  /** Unique per departure: only its own settlement may remove it. */
  marker: string;
};
const readIntent = (value: unknown): DiscardIntent | null => {
  if (!value || typeof value !== "object") return null;
  const { generation, version, tabId, marker } = value as Record<
    string,
    unknown
  >;
  return typeof generation === "string" &&
    typeof tabId === "string" &&
    typeof marker === "string" &&
    Number.isSafeInteger(version)
    ? { generation, version: version as number, tabId, marker }
    : null;
};

/**
 * Compare-and-remove: a stale callback (an older departure, or a mount that
 * reconciled an earlier marker) never erases a newer departure's marker.
 */
function removeIntentIf(key: string | null, marker: string) {
  if (!key) return;
  if (sessionPreferences.read(key, readIntent, null)?.marker === marker)
    sessionPreferences.remove(key);
}

/**
 * The opt-in server-side draft of an unsaved group (UX-014). Inactive until
 * the tenant has an approved retention.
 *
 * - A draft that existed before this tab decided is offered (Restore or
 *   Discard), never overwritten. This tab's own first write makes it the
 *   owner, so its reactive echo is not offered back.
 * - Writes are serialized; an edit arriving while one is pending is queued
 *   and sent next at the version that write produced.
 * - Every write and delete carries the draft's non-reused generation (minted
 *   by the creating tab before its first write) plus the observed version or
 *   this tab's token. A draft recreated after deletion never matches an old
 *   fence, and another tab's revision is never removed. A tab whose first
 *   write is still in flight can still clear it: its own mutations apply in
 *   order, and the server accepts its generation and tab token.
 */
export function useJobScanDraft({
  warehouseId,
  tickets,
  location,
  saving,
}: {
  readonly warehouseId: string;
  readonly tickets: readonly TicketDraft[];
  readonly location: PickedLocation | undefined;
  readonly saving: boolean;
}) {
  const outcome = useQuery(fgRefs.readJobScanDraft, { warehouseId });
  const write = useMutation(fgRefs.writeJobScanDraft);
  const discardMutation = useMutation(fgRefs.discardJobScanDraft);
  const intentKey = useDraftKey(`job-scan-draft-discard:${warehouseId}`);
  const state = outcome?.ok ? outcome.value : undefined;
  const enabled = state?.enabled === true;
  const loaded = state !== undefined;
  const stored = state?.enabled ? state.draft : null;
  const [tabId] = useState(() => crypto.randomUUID());
  const [owned, setOwned] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [discardFailed, setDiscardFailed] = useState(false);
  const [discardRefused, setDiscardRefused] = useState(false);
  const [flushes, setFlushes] = useState(0);
  const version = useRef(0);
  /** The current group's draft generation; null until this tab creates one. */
  const generation = useRef<string | null>(null);
  const inflight = useRef(false);
  const persisted = useRef<string>("");
  const snapshot = JSON.stringify({
    location: location ?? null,
    tickets: tickets.map(toDraftTicket),
  });
  const latest = useRef(snapshot);
  useLayoutEffect(() => {
    latest.current = snapshot;
  });

  // A departure discard left unfinished by an earlier visit of this tab is
  // retried at its version, so a discarded group is never offered as if it
  // were current work. Only an intent found at mount is reconciled here; a
  // departure from this mount settles through its own request.
  const [mountIntent, setMountIntent] = useState<
    DiscardIntent | null | undefined
  >(undefined);
  if (mountIntent === undefined && intentKey)
    setMountIntent(sessionPreferences.read(intentKey, readIntent, null));
  // The same generation is the very draft that departure discarded; the
  // fenced retry decides whether it is still this tab's revision.
  const pendingIntent =
    mountIntent && stored
      ? stored.generation === mountIntent.generation
      : false;
  const retried = useRef(false);
  useEffect(() => {
    if (!intentKey || !loaded || !enabled) return;
    if (!mountIntent) return;
    if (!pendingIntent) {
      // The draft is gone or another tab advanced it: nothing to finish.
      removeIntentIf(intentKey, mountIntent.marker);
      return;
    }
    if (retried.current) return;
    retried.current = true;
    discardMutation({
      warehouseId,
      generation: mountIntent.generation,
      expectedVersion: mountIntent.version,
      tabId: mountIntent.tabId,
    })
      .then((result) => {
        const failure = writeFailure(result);
        // Done, or another tab advanced it (then it is that tab's work and
        // is offered normally): nothing left to finish here.
        if (!failure || failure.code === "STALE_REVISION") {
          removeIntentIf(intentKey, mountIntent.marker);
          setMountIntent(null);
        } else setDiscardFailed(true);
      })
      .catch(() => setDiscardFailed(true));
  }, [
    intentKey,
    loaded,
    enabled,
    mountIntent,
    pendingIntent,
    discardMutation,
    warehouseId,
  ]);

  const offer =
    enabled &&
    !owned &&
    stored !== null &&
    stored !== undefined &&
    (!pendingIntent || discardFailed);
  const active = enabled && loaded && !conflict && (owned || stored === null);

  useEffect(() => {
    if (!active || saving || inflight.current) return;
    if (latest.current === persisted.current) return;
    const timer = setTimeout(() => {
      if (inflight.current) return;
      const sent = latest.current;
      if (sent === persisted.current) return;
      const draft = JSON.parse(sent) as {
        location: PickedLocation | null;
        tickets: DraftTicket[];
      };
      if (!draft.tickets.length && version.current === 0) {
        // Nothing stored and nothing to store.
        persisted.current = sent;
        return;
      }
      // Writing from a no-draft state makes this tab the owner, so the
      // reactive echo of its own first revision is never offered back.
      setOwned(true);
      inflight.current = true;
      const settle = (ok: boolean) => {
        inflight.current = false;
        if (ok) {
          persisted.current = sent;
          // Send any edit that arrived meanwhile, at the new version.
          setFlushes((count) => count + 1);
        }
      };
      if (!draft.tickets.length) {
        void discardMutation({
          warehouseId,
          ...(generation.current ? { generation: generation.current } : {}),
          expectedVersion: version.current,
          tabId,
        })
          .then((result) => {
            const failure = writeFailure(result);
            if (failure?.code === "STALE_REVISION") setConflict(true);
            if (!failure) {
              version.current = 0;
              generation.current = null;
            }
            settle(!failure);
          })
          .catch(() => settle(false));
        return;
      }
      // A create starts a new, never reused generation.
      if (version.current === 0 && generation.current === null)
        generation.current = crypto.randomUUID();
      void write({
        warehouseId,
        expectedVersion: version.current,
        ...(generation.current ? { generation: generation.current } : {}),
        tabId,
        ...(draft.location ? { location: JSON.stringify(draft.location) } : {}),
        tickets: draft.tickets,
      })
        .then((result) => {
          const failure = writeFailure(result);
          if (failure?.code === "STALE_REVISION") setConflict(true);
          if (!failure) version.current += 1;
          settle(!failure);
        })
        .catch(() => settle(false));
    }, SAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [
    active,
    saving,
    snapshot,
    flushes,
    warehouseId,
    write,
    discardMutation,
    tabId,
  ]);

  return {
    enabled,
    /** The saved group offered for restore, with its photo-reselect count. */
    offer: offer
      ? {
          location: readLocation(stored.location),
          tickets: stored.tickets.map(fromDraftTicket),
          photos: stored.tickets.filter(
            (ticket: DraftTicket) => ticket.needsPhoto,
          ).length,
          /** An earlier departure discard of this group did not finish. */
          discardFailed: pendingIntent && discardFailed,
          /** Discard was refused: another tab changed it, or it failed. */
          discardRefused,
        }
      : undefined,
    conflict,
    /**
     * The fence the save uses to remove this tab's own draft, including a
     * first write still in flight (its generation is already known).
     */
    saveFence(): {
      clearDraftGeneration: string;
      clearDraftVersion: number;
      clearDraftTab: string;
    } | null {
      return enabled && owned && generation.current !== null
        ? {
            clearDraftGeneration: generation.current,
            clearDraftVersion: version.current,
            clearDraftTab: tabId,
          }
        : null;
    },
    restore() {
      if (!stored) return;
      version.current = stored.version;
      generation.current = stored.generation ?? null;
      setOwned(true);
    },
    /** Discard the offered draft at the version shown; false if it changed. */
    async discard() {
      if (!stored) return true;
      const result = await discardMutation({
        warehouseId,
        ...(stored.generation ? { generation: stored.generation } : {}),
        expectedVersion: stored.version,
      }).catch(() => null);
      const ok = result !== null && !writeFailure(result);
      setDiscardRefused(!ok);
      if (ok) {
        if (mountIntent) removeIntentIf(intentKey, mountIntent.marker);
        setMountIntent(null);
        version.current = 0;
        generation.current = null;
        persisted.current = "";
        setDiscardFailed(false);
        setOwned(true);
      }
      return ok;
    },
    /**
     * The guard's Discard-and-leave: persist a fenced discard of this tab's
     * own draft. Its version is remembered for this tab session (no content)
     * until the server confirms, so a lost discard is retried on return
     * instead of silently restoring the discarded group.
     */
    discardForDeparture() {
      // Also covers a first write still in flight (version 0, generation set).
      if (!enabled || !owned || generation.current === null) return;
      const fence: DiscardIntent = {
        generation: generation.current,
        version: version.current,
        tabId,
        marker: crypto.randomUUID(),
      };
      if (intentKey) sessionPreferences.write(intentKey, fence);
      version.current = 0;
      generation.current = null;
      void discardMutation({
        warehouseId,
        generation: fence.generation,
        expectedVersion: fence.version,
        tabId,
      })
        .then((result) => {
          const failure = writeFailure(result);
          // Confirmed, or another tab advanced it: nothing left to finish.
          if (!failure || failure.code === "STALE_REVISION")
            removeIntentIf(intentKey, fence.marker);
        })
        .catch(() => undefined);
    },
    /**
     * After a successful save (which cleared it on the server): the next
     * group is a fresh one, with a new generation and autosave resumed.
     */
    settled() {
      version.current = 0;
      generation.current = null;
      persisted.current = "";
      setConflict(false);
      setOwned(true);
    },
  };
}
