"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { useMutation } from "convex/react";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { fgRefs } from "@/lib/convex/finishedGoodsApi";

type SignRef = typeof fgRefs.signTicketPhotoUrls;
type Sign = (
  args: FunctionArgs<SignRef>,
) => Promise<FunctionReturnType<SignRef>>;
type SignedPhoto = { readonly url: string; readonly expiresAt: number };

/** `MAX_SIGNED_PHOTOS` in convex/finishedGoods/attachments.ts. */
const SIGN_BATCH = 50;
/** Re-sign this long before a link expires, so an open page never shows a dead one. */
export const PHOTO_REFRESH_MARGIN_MS = 60_000;

/**
 * Signed R2 photo links for one organization and warehouse. Rows that mount
 * together are signed in one `signTicketPhotoUrls` call per 50 photos. A
 * scope change drops every link and ignores answers still in flight.
 */
class TicketPhotoUrlCache {
  private scope = "";
  /** null: the server would not sign it (gone, foreign or not uploaded). */
  private entries = new Map<string, SignedPhoto | null>();
  private queued = new Set<string>();
  private inFlight = new Set<string>();
  private listeners = new Set<() => void>();
  private pending: { warehouseId: string; sign: Sign } | undefined;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  get(scope: string, assetId: string) {
    return scope === this.scope ? this.entries.get(assetId) : undefined;
  }

  private notify() {
    for (const listener of this.listeners) listener();
  }

  /** Queue a signature unless a fresh link is cached; `force` ignores the cache. */
  request(
    scope: string,
    warehouseId: string,
    assetId: string,
    sign: Sign,
    force = false,
  ) {
    if (scope !== this.scope) {
      this.scope = scope;
      this.entries = new Map();
      this.queued = new Set();
      this.inFlight = new Set();
      this.notify();
    }
    const entry = this.entries.get(assetId);
    const fresh =
      entry === null ||
      (entry !== undefined &&
        entry.expiresAt - PHOTO_REFRESH_MARGIN_MS > Date.now());
    if ((fresh && !force) || this.queued.has(assetId)) return;
    if (this.inFlight.has(assetId)) return;
    this.queued.add(assetId);
    if (this.pending) {
      this.pending = { warehouseId, sign };
      return;
    }
    this.pending = { warehouseId, sign };
    queueMicrotask(() => this.flush());
  }

  private flush() {
    const { warehouseId, sign } = this.pending!;
    this.pending = undefined;
    const { entries, inFlight } = this;
    const ids = [...this.queued];
    this.queued.clear();
    for (let start = 0; start < ids.length; start += SIGN_BATCH) {
      const assetIds = ids.slice(start, start + SIGN_BATCH);
      for (const id of assetIds) inFlight.add(id);
      const settle = (
        signed: readonly ({ assetId: string } & SignedPhoto)[],
      ) => {
        // A scope change replaced these maps; the answer belongs to no one.
        if (entries !== this.entries) return;
        for (const id of assetIds) {
          inFlight.delete(id);
          entries.set(id, null);
        }
        for (const { assetId, url, expiresAt } of signed)
          entries.set(assetId, { url, expiresAt });
        this.notify();
      };
      sign({ warehouseId, assetIds }).then(
        (result) => settle(result.ok ? result.value : []),
        () => settle([]),
      );
    }
  }

  /** Test seam: forget every link. */
  reset() {
    this.scope = "";
    this.entries = new Map();
    this.queued = new Set();
    this.inFlight = new Set();
    this.pending = undefined;
  }
}

export const ticketPhotoUrls = new TicketPhotoUrlCache();

/**
 * The link to show for a scan photo. `imageUrl` (a Convex Storage URL or a
 * local blob) is shown as is. Otherwise `photoAssetId` is signed, batched with
 * other rows, cached and re-signed before it expires. An `<img>` error signs
 * `photoAssetId` once more; there is no second retry.
 */
export function useTicketPhotoUrl({
  warehouseId,
  imageUrl,
  photoAssetId,
}: {
  readonly warehouseId: string;
  readonly imageUrl?: string | undefined;
  readonly photoAssetId?: string | undefined;
}): {
  readonly src: string | undefined;
  /** An R2 link is being signed; the photo exists. */
  readonly pending: boolean;
  readonly onError: () => void;
} {
  const { organization } = useWorkspace();
  const scope = `${organization?.id ?? ""}:${warehouseId}`;
  const sign = useMutation(fgRefs.signTicketPhotoUrls);
  // The asset whose one re-sign after an image error was used.
  const [retried, setRetried] = useState<string>();
  const signedId =
    photoAssetId && (!imageUrl || retried === photoAssetId)
      ? photoAssetId
      : undefined;
  const entry = useSyncExternalStore(
    ticketPhotoUrls.subscribe,
    () => (signedId ? ticketPhotoUrls.get(scope, signedId) : undefined),
    () => undefined,
  );
  const expiresAt = entry?.expiresAt;
  useEffect(() => {
    if (!signedId) return;
    ticketPhotoUrls.request(scope, warehouseId, signedId, sign);
    if (expiresAt === undefined) return;
    // Force: the timer may fire a few ms before Date.now() reaches its target.
    const refresh = setTimeout(
      () => ticketPhotoUrls.request(scope, warehouseId, signedId, sign, true),
      Math.max(0, expiresAt - PHOTO_REFRESH_MARGIN_MS - Date.now()),
    );
    return () => clearTimeout(refresh);
  }, [scope, warehouseId, signedId, sign, expiresAt]);
  return {
    src: signedId ? (entry?.url ?? undefined) : imageUrl,
    pending: Boolean(signedId) && entry === undefined,
    onError: () => {
      if (!photoAssetId || retried === photoAssetId) return;
      // A failed direct URL falls back to a signed link (see signedId); a
      // failed signed link is signed again even if it looked fresh.
      setRetried(photoAssetId);
      if (!imageUrl)
        ticketPhotoUrls.request(scope, warehouseId, photoAssetId, sign, true);
    },
  };
}
