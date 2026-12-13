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
type SignedPhoto = {
  readonly url: string;
  /** The list thumbnail, when the photo was uploaded with one. */
  readonly thumbUrl?: string;
  readonly localExpiresAt: number;
};

/** `MAX_SIGNED_PHOTOS` in convex/finishedGoods/attachments.ts. */
const SIGN_BATCH = 50;
/** Two hours from the UTC hour start guarantees at least one hour from send. */
const PHOTO_LINK_TTL_MS = 3_600_000;
/** At most one signature per photo in this window, even after image errors. */
export const PHOTO_SIGN_BACKSTOP_MS = 60_000;

/**
 * Signed R2 photo links for one organization and warehouse. Rows that mount
 * together are signed in one `signTicketPhotoUrls` call per 50 photos. Expiry
 * is measured on this device's clock from when the call was sent, so a wrong
 * device clock cannot make every link look stale. A failed call shows no
 * photo and is retried once a minute later, or by a mount after that. A scope
 * change drops every link and ignores answers still in flight.
 */
class TicketPhotoUrlCache {
  private scope = "";
  /** null: not signed (gone, foreign, not uploaded, or the call failed). */
  private entries = new Map<string, SignedPhoto | null>();
  /** Failed sign calls in a row per photo; these may be signed again. */
  private failures = new Map<string, number>();
  private queued = new Set<string>();
  private inFlight = new Set<string>();
  private sentAt = new Map<string, number>();
  /** Links already re-signed after an image error. */
  private retried = new Set<string>();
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

  /**
   * Queue a signature when no live link is cached, or, with `failedUrl`, when
   * that cached link failed to load and was not re-signed before.
   */
  request(
    scope: string,
    warehouseId: string,
    assetId: string,
    sign: Sign,
    failedUrl?: string,
  ) {
    if (scope !== this.scope) {
      this.clear(scope);
      this.notify();
    }
    if (this.queued.has(assetId) || this.inFlight.has(assetId)) return;
    const entry = this.entries.get(assetId);
    const now = Date.now();
    if (failedUrl === undefined) {
      if (entry === null && !this.failures.has(assetId)) return;
      if (entry && entry.localExpiresAt > now) return;
    } else if (entry?.url !== failedUrl || this.retried.has(failedUrl)) return;
    const last = this.sentAt.get(assetId);
    if (last !== undefined && now - last < PHOTO_SIGN_BACKSTOP_MS) return;
    if (failedUrl !== undefined) this.retried.add(failedUrl);
    this.sentAt.set(assetId, now);
    this.queued.add(assetId);
    const first = !this.pending;
    this.pending = { warehouseId, sign };
    if (first) queueMicrotask(() => this.flush());
  }

  private flush() {
    const { warehouseId, sign } = this.pending!;
    this.pending = undefined;
    const { entries, inFlight } = this;
    const ids = [...this.queued];
    this.queued.clear();
    const localExpiresAt = Date.now() + PHOTO_LINK_TTL_MS;
    for (let start = 0; start < ids.length; start += SIGN_BATCH) {
      const assetIds = ids.slice(start, start + SIGN_BATCH);
      for (const id of assetIds) inFlight.add(id);
      // undefined: the call failed.
      const settle = (
        signed?: readonly { assetId: string; url: string; thumbUrl?: string }[],
      ) => {
        // A scope change replaced these maps; the answer belongs to no one.
        if (entries !== this.entries) return;
        const { failures, scope } = this;
        let retry = false;
        for (const id of assetIds) {
          inFlight.delete(id);
          entries.set(id, null);
          if (signed) failures.delete(id);
          else {
            const count = (failures.get(id) ?? 0) + 1;
            failures.set(id, count);
            retry ||= count === 1;
          }
        }
        for (const { assetId, url, thumbUrl } of signed ?? [])
          entries.set(assetId, {
            url,
            ...(thumbUrl ? { thumbUrl } : {}),
            localExpiresAt,
          });
        this.notify();
        // One automatic retry once the backstop allows it; later ones need a mount.
        if (retry)
          setTimeout(() => {
            if (entries !== this.entries) return;
            for (const id of assetIds)
              if (failures.get(id) === 1)
                this.request(scope, warehouseId, id, sign);
          }, PHOTO_SIGN_BACKSTOP_MS);
      };
      sign({ warehouseId, assetIds }).then(
        (result) => settle(result.ok ? result.value : undefined),
        () => settle(),
      );
    }
  }

  private clear(scope: string) {
    this.scope = scope;
    this.entries = new Map();
    this.queued = new Set();
    this.inFlight = new Set();
    this.sentAt = new Map();
    this.failures = new Map();
    this.retried = new Set();
  }

  /** Test seam: forget every link. */
  reset() {
    this.clear("");
    this.pending = undefined;
  }
}

export const ticketPhotoUrls = new TicketPhotoUrlCache();

/**
 * The link to show for a scan photo. `imageUrl` (a Convex Storage URL or a
 * local blob) is shown as is, and falls back to signing `photoAssetId` when it
 * fails. A signed link is fetched when a row mounts without a live one, and
 * re-signed once when it fails to load. A link that stays on screen is never
 * refreshed: a loaded image keeps working after its link expires. `thumbSrc`
 * is the signed list thumbnail, when the photo has one; `src` stays the full
 * photo for the dialog and for the thumbnail's fallback.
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
  readonly thumbSrc: string | undefined;
  /** An R2 link is being signed; the photo exists. */
  readonly pending: boolean;
  readonly onError: () => void;
} {
  const { organization } = useWorkspace();
  const scope = `${organization?.id ?? ""}:${warehouseId}`;
  const sign = useMutation(fgRefs.signTicketPhotoUrls);
  // The asset whose direct `imageUrl` failed to load.
  const [fallback, setFallback] = useState<string>();
  const signedId =
    photoAssetId && (!imageUrl || fallback === photoAssetId)
      ? photoAssetId
      : undefined;
  const entry = useSyncExternalStore(
    ticketPhotoUrls.subscribe,
    () => (signedId ? ticketPhotoUrls.get(scope, signedId) : undefined),
    () => undefined,
  );
  useEffect(() => {
    if (signedId) ticketPhotoUrls.request(scope, warehouseId, signedId, sign);
  }, [scope, warehouseId, signedId, sign]);
  return {
    src: signedId ? (entry?.url ?? undefined) : imageUrl,
    thumbSrc: signedId ? entry?.thumbUrl : undefined,
    pending: Boolean(signedId) && entry === undefined,
    onError: () => {
      if (signedId && entry)
        ticketPhotoUrls.request(scope, warehouseId, signedId, sign, entry.url);
      else if (!signedId && photoAssetId) setFallback(photoAssetId);
    },
  };
}
