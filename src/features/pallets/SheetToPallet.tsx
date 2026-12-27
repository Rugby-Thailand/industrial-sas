"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { QueryGate } from "@/components/system/QueryGate";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/Notice";
import { PageContainer } from "@/components/ui/PageContainer";
import { StickyActionBar } from "@/components/ui/StickyActionBar";
import { ScanField, useProducts, useStockCommand } from "@/features/storageKit";
import { useBrowserQuery } from "@/hooks/useBrowserQuery";
import { Link } from "@/i18n/navigation";
import { updateBrowserQuery } from "@/lib/browser/history";
import { useQuery } from "@/lib/convex/react";
import { historyRefs, oldSheetRefs } from "@/lib/convex/stockApi";
import { guardedNavigate } from "@/lib/navigationGuard";
import { palletJobPath } from "@/lib/storageMapPaths";
import { OldSheetsForm } from "./OldSheetsForm";
import { OldSheetsPallets } from "./OldSheetsPallets";
import { PackHeader } from "./PackHeader";
import { readPrintAtOnce } from "./printMemory";
import { useStickerPrint } from "./useStickerPrint";

/**
 * An old paper sheet becomes a pallet, with all other sheets of its job. The
 * job is in the address (`oldSheetsPath`), so afterwards the same page shows
 * the pallets, also to somebody who comes later.
 */
export function SheetToPalletScreen() {
  const t = useTranslations("PalletsFloor.sheets");
  const { readiness, selectedWarehouseId } = useWorkspace();
  const { search } = useBrowserQuery();
  const number = new URLSearchParams(search).get("number")?.trim() ?? "";
  const ready =
    readiness.kind === "READY_TO_QUERY" && selectedWarehouseId !== undefined;
  return (
    <PageContainer size="compact" actionInset="responsive">
      {ready ? null : <PackHeader title={t("untitled")} />}
      <QueryGate scope="WAREHOUSE" loadingLabel={t("loading")}>
        {(warehouseId) =>
          number ? (
            <OldSheets
              key={`${warehouseId} ${number}`}
              warehouseId={warehouseId}
              number={number}
            />
          ) : (
            <WhichJob />
          )
        }
      </QueryGate>
    </PageContainer>
  );
}

function WhichJob() {
  const t = useTranslations("PalletsFloor.sheets");
  return (
    <>
      <PackHeader title={t("untitled")} />
      <div className="mx-auto w-full max-w-72">
        <ScanField
          label={t("number")}
          onCode={(code) =>
            guardedNavigate(() =>
              updateBrowserQuery((query) => query.set("number", code), {
                mode: "push",
              }),
            )
          }
        />
      </div>
    </>
  );
}

function OldSheets({
  warehouseId,
  number,
}: {
  readonly warehouseId: string;
  readonly number: string;
}) {
  const t = useTranslations("PalletsFloor.sheets");
  const answer = useQuery(oldSheetRefs.sheets, { warehouseId, number });
  const { products, loading } = useProducts(warehouseId);
  const convert = useStockCommand(oldSheetRefs.convert);
  const history = useStockCommand(historyRefs.undo);
  const stickers = useStickerPrint(warehouseId);
  const [undone, setUndone] = useState(false);
  if (!answer?.ok || (loading && !answer.value?.job))
    return (
      <>
        <PackHeader title={t("title", { number })} />
        <LedgerPanelStatus
          state={
            answer && !answer.ok
              ? { kind: "DENIED", requestId: answer.requestId }
              : { kind: "LOADING" }
          }
          label={t("loading")}
        />
      </>
    );
  const page = answer.value;
  if (!page)
    return (
      <>
        <PackHeader title={t("title", { number })} />
        <Notice tone="warning" title={t("mayNot")} />
      </>
    );
  const { job, count, most } = page;
  if (job?.pallets.length)
    return (
      <>
        <PackHeader title={t("made.title", { number: job.number })} />
        <OldSheetsPallets
          job={job}
          storing={page.storing}
          asked={stickers.asked}
          onPrint={stickers.print}
          undo={history}
          onUndo={(historyId) =>
            history.run({ warehouseId, historyId }, () => {
              convert.clear();
              setUndone(true);
            })
          }
        />
        {stickers.sheet}
      </>
    );
  if (job)
    return (
      <>
        <PackHeader title={t("made.title", { number: job.number })} />
        <Notice
          title={
            job.codes
              ? t("made.on", { codes: job.codes })
              : t("made.isJob", { number: job.number })
          }
        />
        <StickyActionBar placement="responsive">
          <Button asChild className="h-14 w-full text-lg">
            <Link href={palletJobPath(job.id)}>{t("made.openJob")}</Link>
          </Button>
        </StickyActionBar>
      </>
    );
  return (
    <>
      <PackHeader
        title={t("title", { number: page.number })}
        meta={count ? t("count", { count }) : undefined}
      />
      {undone ? <Notice tone="success" title={t("undone")} /> : null}
      {count > most ? (
        <Notice tone="warning" title={t("tooMany", { count, most })} />
      ) : count ? (
        <OldSheetsForm
          warehouseId={warehouseId}
          page={page}
          products={products}
          convert={convert}
          onDone={(palletIds) => {
            setUndone(false);
            history.clear();
            const [first, ...others] = palletIds;
            // The computer at the bay that prints without asking.
            if (first !== undefined && readPrintAtOnce())
              stickers.print(first, ...others);
          }}
        />
      ) : (
        <Notice title={t("none", { number: page.number })} />
      )}
    </>
  );
}
