"use client";

import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/Notice";
import { usePointInTimeQuery } from "@/hooks/usePointInTimeQuery";
import {
  fgRefs,
  type RecommendationList,
  type ZonePreview,
} from "@/lib/convex/finishedGoodsApi";
import { useFGText } from "./shared";

export const RECOMMENDATION_STALE_MS = 30_000;

export function useStorageRecommendations(
  warehouseId: string,
  palletId: string,
  measured: boolean,
) {
  return usePointInTimeQuery(
    fgRefs.recommend,
    measured ? { warehouseId, palletId, view: "list" } : "skip",
    { staleAfterMs: RECOMMENDATION_STALE_MS },
  );
}

export function useMoveRecommendations(warehouseId: string, palletId: string) {
  return usePointInTimeQuery(
    fgRefs.recommendMove,
    { warehouseId, palletId, view: "list" },
    { staleAfterMs: RECOMMENDATION_STALE_MS },
  );
}

export function openingZonesOf(
  list: RecommendationList | undefined,
): readonly ZonePreview[] | undefined {
  return list && "openingZones" in list ? list.openingZones : undefined;
}

export function RecommendationErrorNotice({
  title,
  body,
  onRetry,
}: {
  readonly title: string;
  readonly body?: string;
  readonly onRetry: () => void;
}) {
  const { tr } = useFGText();
  return (
    <Notice
      tone="danger"
      title={title}
      {...(body ? { body } : {})}
      action={
        <Button onClick={onRetry}>{tr("Try again", "ลองอีกครั้ง")}</Button>
      }
    />
  );
}
