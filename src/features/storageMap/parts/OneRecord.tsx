"use client";

import { useTranslations } from "next-intl";
import { useState, type ReactNode } from "react";
import { DataGate } from "@/components/system/DataGate";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Notice } from "@/components/ui/Notice";
import type { TenantOutcome } from "@/lib/convex/ledgerState";
import { useDesk } from "../desk/DeskContext";
import { PanelPage } from "../desk/PanelPage";
import type { DeskPage } from "../desk/pages";

/** The answer for an address without an id. */
export const NO_RECORD = { ok: true, requestId: "", value: null } as const;

/**
 * A page about one record: it waits for it, or says that it is not there. A
 * record that is read again, such as at midnight, stays on the page, and with
 * it what somebody typed.
 */
export function OneRecord<Value>({
  outcome,
  title,
  gone,
  parent,
  children,
}: {
  readonly outcome: TenantOutcome<Value | null> | undefined;
  /** While the record itself is not here. */
  readonly title: string;
  readonly gone: string;
  readonly parent: DeskPage;
  readonly children: (value: Value) => ReactNode;
}) {
  const live = outcome?.ok ? outcome.value : null;
  const [last, setLast] = useState(live);
  if (outcome && last !== live) setLast(live);
  const value = outcome ? live : last;
  if (value !== null) return children(value);
  return (
    <PanelPage title={title} parent={parent}>
      <DataGate outcome={outcome}>
        {() => <EmptyState compact title={gone} />}
      </DataGate>
    </PanelPage>
  );
}

/** The map and the stock beside the page are of another building. */
export function Elsewhere({
  title,
  parent,
  text,
  buildingId,
}: {
  readonly title: string;
  readonly parent: DeskPage;
  /** Names the building the record belongs to. */
  readonly text: string;
  readonly buildingId: string;
}) {
  const t = useTranslations("StockMap");
  const { open, page } = useDesk();
  return (
    <PanelPage title={title} parent={parent}>
      <Notice
        tone="accent"
        title={text}
        action={
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => open(page, { replace: true, buildingId })}
          >
            {t("openThere")}
          </Button>
        }
      />
    </PanelPage>
  );
}
