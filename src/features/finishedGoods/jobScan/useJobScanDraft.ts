"use client";

import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "convex/react";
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
    ...(ticket.previewUrl || ticket.imageUrl || ticket.imageAssetId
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
 * The opt-in server-side draft of an unsaved group (UX-014). Inactive until
 * the tenant has an approved retention. An existing draft must be restored
 * or discarded before this tab writes, and a newer draft from another tab
 * stops autosave instead of overwriting it.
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
  const discardDraft = useMutation(fgRefs.discardJobScanDraft);
  const state = outcome?.ok ? outcome.value : undefined;
  const enabled = state?.enabled === true;
  const stored = state?.enabled ? state.draft : null;
  const [decided, setDecided] = useState(false);
  const [conflict, setConflict] = useState(false);
  const version = useRef(0);
  const writing = useRef(false);
  // A draft found before this tab decided is offered, never overwritten.
  const offer = enabled && !decided && stored !== null && stored !== undefined;
  const active = enabled && !conflict && (decided || stored === null);
  const snapshot = JSON.stringify([
    location ?? null,
    tickets.map(toDraftTicket),
  ]);

  useEffect(() => {
    if (!active || saving || writing.current) return;
    const timer = setTimeout(() => {
      const [, draftTickets] = JSON.parse(snapshot) as [unknown, DraftTicket[]];
      writing.current = true;
      const done = () => {
        writing.current = false;
      };
      if (!draftTickets.length) {
        if (version.current === 0) return done();
        void discardDraft({ warehouseId })
          .then(() => {
            version.current = 0;
          })
          .finally(done);
        return;
      }
      void write({
        warehouseId,
        expectedVersion: version.current,
        ...(location ? { location: JSON.stringify(location) } : {}),
        tickets: draftTickets,
      })
        .then((result) => {
          const failure = writeFailure(result);
          if (failure?.code === "STALE_REVISION") setConflict(true);
          else if (!failure) version.current += 1;
        })
        .finally(done);
    }, SAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [active, saving, snapshot, warehouseId, write, discardDraft, location]);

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
        }
      : undefined,
    conflict,
    restore() {
      if (!stored) return;
      version.current = stored.version;
      setDecided(true);
    },
    async discard() {
      setDecided(true);
      version.current = 0;
      await discardDraft({ warehouseId });
    },
    /** After a successful save (which cleared it on the server). */
    settled() {
      version.current = 0;
      setDecided(true);
    },
  };
}
