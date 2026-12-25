"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useMemo, type ReactNode } from "react";
import { DataGate } from "@/components/system/DataGate";
import { Button } from "@/components/ui/button";
import { DescriptionList } from "@/components/ui/DescriptionList";
import { EmptyState } from "@/components/ui/EmptyState";
import { ListRow } from "@/components/ui/ListRow";
import { Notice } from "@/components/ui/Notice";
import { useQuery } from "@/lib/convex/react";
import { historyRefs, type HistoryEntry } from "@/lib/convex/stockApi";
import { roundPieces } from "../../../../convex/model/stock/shipping";
import { useStockTexts } from "../data/useStockTexts";
import { useDesk, useMapLayer } from "../desk/DeskContext";
import { PanelPage } from "../desk/PanelPage";
import type { DeskPage } from "../desk/pages";
import { Group } from "../parts/Group";
import { TaskFailure } from "../parts/TaskFoot";
import { useStockTask } from "../parts/useStockTask";
import { useWords } from "../parts/useWords";
import { SpotLink, TextLink } from "../parts/SpotLink";
import { useGo } from "../parts/useGo";

const HISTORY: DeskPage = { at: "reports", tab: "history" };
/** Goods of these came from the other side; of the rest they went there. */
const CAME = new Set(["RECEIVED", "CUSTOMER_RETURN", "CAME_FROM_BUILDING"]);

export function EntryPage({ id }: { readonly id: string | undefined }) {
  const t = useTranslations("StockOffice.entry");
  const { warehouseId } = useDesk();
  const outcome = useQuery(
    historyRefs.entry,
    id === undefined ? "skip" : { warehouseId, historyId: id },
  );
  const entry = outcome?.ok ? outcome.value : undefined;
  if (entry) return <Entry entry={entry} />;
  return (
    <PanelPage title={t("title")} parent={HISTORY}>
      {id === undefined || entry === null ? (
        <EmptyState compact title={t("gone")} />
      ) : (
        <DataGate outcome={outcome}>{() => null}</DataGate>
      )}
    </PanelPage>
  );
}

function Entry({ entry }: { readonly entry: HistoryEntry }) {
  const t = useTranslations("StockOffice.entry");
  const kinds = useTranslations("StockOffice.history.kinds");
  const format = useFormatter();
  const { warehouseId, open } = useDesk();
  const { eventText, errorText, reasonText } = useStockTexts();
  const words = useWords();
  const go = useGo();
  const task = useStockTask(historyRefs.undo);
  const { places, pallets, lines, undo, undone, reason, party } = entry;
  useMapLayer(
    useMemo(
      () =>
        places.length ? { selected: places.map(({ code }) => code) } : null,
      [places],
    ),
  );
  const facts = [
    ...(reason ? [{ label: t("reason"), value: reasonText(reason) }] : []),
    ...(party
      ? [{ label: t(CAME.has(entry.kind) ? "from" : "to"), value: party }]
      : []),
  ];
  const signed = (pieces: number) =>
    format.number(pieces, { signDisplay: "exceptZero" });
  const byProduct = new Map<string, number>();
  for (const { productId, pieces } of lines)
    byProduct.set(
      productId,
      roundPieces((byProduct.get(productId) ?? 0) + pieces),
    );
  /** More of one product does not make up for less of another. */
  const same = [...byProduct.values()].every((pieces) => pieces === 0);
  /** Only who may see costs gets values, and only lots with a cost have one. */
  const value = lines.some((line) => line.value !== undefined)
    ? lines.reduce((sum, line) => sum + (line.value ?? 0), 0)
    : undefined;
  const mayUndo = !undone && undo === null;
  const why = !undone && undo && undo.code !== "NOT_ALLOWED" ? undo : undefined;
  const later = why?.later;
  return (
    <PanelPage
      title={kinds(entry.kind)}
      facts={words.line(words.moment(entry.at), entry.by.name)}
      parent={HISTORY}
      foot={
        mayUndo ? (
          <Button
            type="button"
            variant="outline"
            pending={task.busy}
            onClick={() =>
              // It stays open and says who undid it.
              task.act({ warehouseId, historyId: entry.id }, t("done"))
            }
          >
            {t("undo")}
          </Button>
        ) : undefined
      }
    >
      <p className="text-sm">{eventText(entry.text)}</p>
      {undone ? (
        <Notice
          title={t("undoneBy", {
            name: undone.by.name,
            when: words.moment(undone.at),
          })}
        />
      ) : null}
      {facts.length ? <DescriptionList layout="dense" items={facts} /> : null}
      {lines.length ? (
        <>
          <Group
            title={t("stock")}
            meta={null}
            items={lines.map((line, i) => ({ ...line, i }))}
            keyOf={({ i }) => i}
          >
            {({ productId, name, lot, pieces, unit, pallets: count }) => (
              <ListRow
                title={name}
                facts={words.line(
                  lot && t("lot", { lot }),
                  count !== 0 && words.pallets(Math.abs(count)),
                )}
                value={`${signed(pieces)} ${unit}`}
                onOpen={() => open({ at: "product", id: productId })}
              />
            )}
          </Group>
          {value !== undefined && value !== 0 ? (
            <p className="text-sm text-muted">
              {t(value < 0 ? "lessValue" : "moreValue", {
                amount: words.money(Math.abs(value)),
              })}
            </p>
          ) : null}
        </>
      ) : null}
      {same && entry.kind !== "SETTINGS" ? (
        <p className="text-sm text-muted">{t("samePieces")}</p>
      ) : null}
      {pallets.length ? (
        <Links title={t("pallets")}>
          {pallets.map(({ id, code }) => (
            <TextLink key={id} onClick={() => go.pallet(id)}>
              {code}
            </TextLink>
          ))}
        </Links>
      ) : null}
      {places.length ? (
        <Links title={t("spots")}>
          {places.map(({ id, code }) => (
            <span key={id}>
              <SpotLink id={id} code={code} />
            </span>
          ))}
        </Links>
      ) : null}
      {why ? (
        <Notice
          title={errorText(why.code)}
          {...(later
            ? {
                body: t("later", {
                  change: eventText(later.text),
                  when: words.moment(later.at),
                }),
                action: (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      open(
                        { at: "entry", id: later.id },
                        later.buildingId === entry.buildingId
                          ? {}
                          : { buildingId: later.buildingId },
                      )
                    }
                  >
                    {t("openLater")}
                  </Button>
                ),
              }
            : {})}
        />
      ) : null}
      <TaskFailure task={task} />
    </PanelPage>
  );
}

function Links({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <h3 className="text-xs font-medium text-muted">{title}</h3>
      <div className="flex flex-wrap gap-x-4 gap-y-3 text-sm">{children}</div>
    </div>
  );
}
