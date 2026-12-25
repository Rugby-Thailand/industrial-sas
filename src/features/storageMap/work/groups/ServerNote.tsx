"use client";

import { useTranslations } from "next-intl";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import type { Waiting } from "../useWaiting";

/** Below the lists: some are still coming, refused, or longer than shown. */
export function ServerNote({
  lists,
}: {
  readonly lists: readonly Waiting<unknown>[];
}) {
  const t = useTranslations("StockWork.todo");
  const denied = lists.find((list) => list.denied !== undefined)?.denied;
  return (
    <>
      {denied === undefined ? null : (
        <LedgerPanelStatus state={{ kind: "DENIED", requestId: denied }} />
      )}
      {lists.some(({ loading }) => loading) ? (
        <p role="status" className="text-xs text-muted">
          {t("loading")}
        </p>
      ) : null}
      {lists.some(({ more }) => more) ? (
        <p className="text-xs text-muted">{t("cutOff")}</p>
      ) : null}
    </>
  );
}
