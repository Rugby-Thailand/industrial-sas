"use client";

import { ArrowRight, Pencil, ScanLine } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useState } from "react";
import { useNavigationDraft } from "@/components/navigation/navigationDraft";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { DataGate } from "@/components/system/DataGate";
import { QueryGate } from "@/components/system/QueryGate";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { ErrorNotice, Notice } from "@/components/ui/Notice";
import { PageContainer } from "@/components/ui/PageContainer";
import { StickyActionBar } from "@/components/ui/StickyActionBar";
import { NumberBox, useStockCommand } from "@/features/storageKit";
import { useBrowserQuery } from "@/hooks/useBrowserQuery";
import { useBusinessDate } from "@/hooks/useBusinessClock";
import { useCan } from "@/hooks/useCan";
import { useWorkflowStep } from "@/hooks/useWorkflowStep";
import { Link, useRouter } from "@/i18n/navigation";
import { useQuery } from "@/lib/convex/react";
import {
  packingRefs,
  type StickerPage,
  type StickerPallet,
} from "@/lib/convex/stockApi";
import { ROUTES } from "@/lib/navigation";
import { guardedNavigate } from "@/lib/navigationGuard";
import { countsWhole } from "../../../convex/model/stock/amounts";
import {
  usualAfter,
  type NextChoice,
  type NextSign,
} from "../../../convex/model/stock/nextSigns";
import { CustomerSign } from "./CustomerSign";
import { NextChoices, NextMark, useSignName } from "./NextSign";
import { PackHeader } from "./PackHeader";
import { SharedCount, useSharedCount } from "./SharedPallet";
import { StickerScreen } from "./StickerScreen";

/**
 * At a machine: the pallet was scanned, and now it says what comes after this.
 * The sticker is printed again with the same number.
 */
export function MachineScreen() {
  const t = useTranslations("PalletsFloor.next");
  const { readiness, selectedWarehouseId } = useWorkspace();
  const ready =
    readiness.kind === "READY_TO_QUERY" && selectedWarehouseId !== undefined;
  return (
    <PageContainer size="compact" actionInset="responsive">
      {ready ? null : <PackHeader title={t("title")} />}
      <QueryGate scope="WAREHOUSE" loadingLabel={t("loading")}>
        {(warehouseId) => (
          <Machine key={warehouseId} warehouseId={warehouseId} />
        )}
      </QueryGate>
    </PageContainer>
  );
}

function Machine({ warehouseId }: { readonly warehouseId: string }) {
  const palletId = new URLSearchParams(useBrowserQuery().search).get("pallet");
  return palletId === null ? (
    <NoPallet />
  ) : (
    <Pallet key={palletId} warehouseId={warehouseId} palletId={palletId} />
  );
}

function NoPallet() {
  const t = useTranslations("PalletsFloor.next");
  return (
    <>
      <PackHeader title={t("title")} />
      <Button asChild className="h-14 w-full text-lg">
        <Link href={ROUTES.palletFloor}>
          <ScanLine aria-hidden="true" />
          {t("scan")}
        </Link>
      </Button>
    </>
  );
}

function Pallet({
  warehouseId,
  palletId,
}: {
  readonly warehouseId: string;
  readonly palletId: string;
}) {
  const t = useTranslations("PalletsFloor.next");
  const { organization } = useWorkspace();
  const router = useRouter();
  const today = useBusinessDate(organization?.timezone);
  const answer = useQuery(packingRefs.stickers, {
    warehouseId,
    palletIds: [palletId],
  });
  // Held here: the form is gone once the change is made.
  const done = useStockCommand(packingRefs.machineDone);
  const [printed, setPrinted] = useState<string | null>(null);
  const step = useWorkflowStep(
    "machined",
    "pallet-machined",
    printed !== null,
    () => setPrinted(null),
  );
  if (printed !== null)
    return (
      <>
        <PackHeader title={t("title")} />
        <StickerScreen
          warehouseId={warehouseId}
          palletIds={[palletId]}
          fresh
          busy={!step.active}
          change={{ historyId: printed, onUndone: step.back }}
          nextLabel={t("finish")}
          onNext={() => guardedNavigate(() => router.push(ROUTES.palletFloor))}
        />
      </>
    );
  return (
    <DataGate outcome={answer}>
      {(page) =>
        page?.pallets[0] && today ? (
          <AtMachine
            warehouseId={warehouseId}
            pallet={page.pallets[0]}
            signs={page.signs}
            done={done}
            onDone={(historyId) => {
              setPrinted(historyId);
              done.complete(step.enter);
            }}
          />
        ) : (
          <>
            <PackHeader title={t("title")} />
            <EmptyState title={t("gone")} />
          </>
        )
      }
    </DataGate>
  );
}

function AtMachine({
  warehouseId,
  pallet,
  signs,
  done,
  onDone,
}: {
  readonly warehouseId: string;
  readonly pallet: StickerPallet;
  readonly signs: StickerPage["signs"];
  readonly done: ReturnType<
    typeof useStockCommand<typeof packingRefs.machineDone>
  >;
  readonly onDone: (historyId: string) => void;
}) {
  const t = useTranslations("PalletsFloor.next");
  const format = useFormatter();
  const name = useSignName();
  const mayPack = useCan("stock", "handleGoods");
  const now: NextChoice = pallet.next ?? "READY";
  const [picked, setPicked] = useState<NextChoice | null>(null);
  const to =
    picked !== null && (picked === "READY" || signs.includes(picked))
      ? picked
      : usualAfter(signs, now === "READY" ? null : (now as NextSign));
  // The pallet as it was when somebody started to count it.
  const [counting, setCounting] = useState<StickerPallet | null>(null);
  const [all, setAll] = useState<number | null>(null);
  const count = useSharedCount((counting ?? pallet).shares);
  const was = counting?.pieces ?? pallet.pieces;
  const pieces = !counting ? was : count.shared ? count.total : all;
  const changed =
    counting !== null && (count.shared ? count.changed : all !== was);
  const draft = useNavigationDraft({
    dirty: changed,
    pending: false,
    discard: () => {
      setCounting(null);
      count.reset();
    },
  });
  const header = (
    <PackHeader
      title={pallet.code}
      meta={
        <span>
          {[t(`at.${now}`), pallet.job?.customer.name]
            .filter(Boolean)
            .join(" · ")}
        </span>
      }
    >
      {pallet.job ? (
        <CustomerSign customer={pallet.job.customer} size={32} />
      ) : null}
    </PackHeader>
  );
  const problem = !pallet.here
    ? t("gone")
    : !signs.length
      ? t("off")
      : !mayPack
        ? t("mayNot")
        : null;
  if (problem !== null)
    return (
      <>
        {header}
        <Notice title={problem} />
      </>
    );
  const { unit } = pallet.product;
  const whole = countsWhole(unit);
  const more =
    done.failure?.code === "MORE_THAN_ORDERED"
      ? Number(done.failure.values?.more)
      : undefined;
  const ready = (to !== now || changed) && !!pieces && (!changed || count.fits);
  const label =
    more !== undefined
      ? t("sendAll", { pieces: pieces ?? 0 })
      : to === now
        ? t("save")
        : to === "READY"
          ? t("done")
          : now === "PRINT" && to === "CUT"
            ? t("printedCut")
            : t("now", { sign: name(to) });
  const save = () =>
    done.run(
      {
        warehouseId,
        palletId: pallet.id,
        rev: counting?.rev ?? pallet.rev,
        next: to,
        ...(changed && pieces
          ? {
              pieces,
              ...count.args,
              ...(more === undefined ? {} : { over: more }),
            }
          : {}),
      },
      ({ historyId }) => {
        draft.settle();
        setCounting(null);
        onDone(historyId!);
      },
    );
  return (
    <>
      {header}
      <div className="grid justify-items-center gap-4">
        <div className="flex items-center justify-center gap-4 py-2">
          <NextMark next={now} size={88} />
          <ArrowRight aria-hidden="true" className="size-8 text-muted" />
          <NextMark next={to} size={88} />
        </div>
        <NextChoices
          signs={signs}
          chosen={to}
          disabled={done.busy}
          onChoose={(next) => {
            done.clear();
            setPicked(next);
          }}
        />
        {!counting ? (
          pallet.open ? (
            <Button
              variant="ghost"
              size="sm"
              disabled={done.busy}
              onClick={() => {
                setCounting(pallet);
                setAll(pallet.pieces);
              }}
            >
              {t("count", { pieces: format.number(was), unit })}
              <Pencil aria-hidden="true" />
            </Button>
          ) : null
        ) : count.shared ? (
          <SharedCount
            count={count}
            label={t("pieces")}
            unit={unit}
            disabled={done.busy}
            onChange={done.clear}
          />
        ) : (
          <NumberBox
            big
            steps
            className="w-full max-w-72 text-center"
            label={t("pieces")}
            unit={unit}
            whole={whole}
            min={whole ? 1 : 0.001}
            value={all}
            disabled={done.busy}
            onChange={(next) => {
              done.clear();
              setAll(next);
            }}
          />
        )}
      </div>
      <StickyActionBar placement="responsive">
        <ErrorNotice message={done.failure?.message ?? null} />
        <Button
          className="h-14 w-full text-lg"
          pending={done.busy}
          disabled={!ready}
          onClick={save}
        >
          {label}
        </Button>
      </StickyActionBar>
    </>
  );
}
