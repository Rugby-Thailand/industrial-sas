"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { ChangeList, type Change } from "@/components/ui/ChangeList";
import { Notice } from "@/components/ui/Notice";
import { lotRefs, type LotPage } from "@/lib/convex/stockApi";
import { LOT_REASONS } from "../../../../convex/model/stock/reasons";
import { useStockTexts } from "../data/useStockTexts";
import { useDesk } from "../desk/DeskContext";
import { PanelPage } from "../desk/PanelPage";
import { NumberBox } from "../parts/NumberBox";
import { ReasonChoices } from "../parts/ReasonChoices";
import { TaskFoot } from "../parts/TaskFoot";
import { useWords } from "../parts/useWords";
import { inParts } from "../parts/inParts";
import { TaskState } from "../parts/TaskParts";
import { useParts } from "../parts/useParts";
import { useHeld } from "../parts/useHeld";
import { DayField, PAIR, TextLine } from "../parts/fields";
import { palletsBehind } from "./lotDates";

const MOST_COST = 10_000_000;

interface Fields {
  readonly expiresOn: string;
  readonly receivedOn: string;
  readonly supplierName: string;
  readonly supplierLot: string;
  readonly unitCost: number | null;
}

const fieldsOf = (lot: LotPage): Fields => ({
  expiresOn: lot.expiresOn ?? "",
  receivedOn: lot.receivedOn,
  supplierName: lot.supplierName ?? "",
  supplierLot: lot.supplierLot ?? "",
  unitCost: lot.unitCost ?? null,
});

/** Corrects a lot, wherever its pallets are. */
export function LotEditPage({ live }: { readonly live: LotPage }) {
  const t = useTranslations("StockGoods.lotEdit");
  const words = useWords();
  const { errorText, eventText } = useStockTexts();
  const { warehouseId, building, board, today } = useDesk();
  /** Only what somebody changed; the rest follows the lot. */
  const [draft, setDraft] = useState<Partial<Fields>>({});
  const [reason, setReason] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const task = useParts(lotRefs.save, {
    dirty: Object.keys(draft).length > 0 || reason !== null,
    reset: () => {
      setDraft({});
      setReason(null);
    },
  });
  const lot = useHeld(live, task.busy);
  const { code, product } = lot;
  const was = fieldsOf(lot);
  const form = { ...was, ...draft };
  const change = (part: Partial<Fields>) => {
    setDraft({ ...draft, ...part });
    task.clear();
  };
  /** A change of the date in several parts stopped before the last one. */
  const behind = palletsBehind(lot);
  const seesCost = lot.unitCost !== undefined;
  const dated =
    lot.expiresOn !== null ||
    board.products.get(product.productId)?.shelfLifeDays !== undefined;

  const differs = {
    expiresOn: form.expiresOn !== was.expiresOn,
    receivedOn: form.receivedOn !== was.receivedOn,
    supplierName: form.supplierName.trim() !== was.supplierName,
    supplierLot: form.supplierLot.trim() !== was.supplierLot,
    unitCost: seesCost && form.unitCost !== was.unitCost,
  };
  const day = (value: string) => (value ? words.day(value) : t("nothing"));
  const text = (value: string) => value.trim() || t("nothing");
  const money = (value: number | null) =>
    value === null ? t("nothing") : words.money(value);
  const changes: Change[] = (
    [
      ["expiresOn", day(was.expiresOn), day(form.expiresOn)],
      ["receivedOn", day(was.receivedOn), day(form.receivedOn)],
      ["supplierName", text(was.supplierName), text(form.supplierName)],
      ["supplierLot", text(was.supplierLot), text(form.supplierLot)],
      ["unitCost", money(was.unitCost), money(form.unitCost)],
    ] as const
  ).flatMap(([id, before, after]) =>
    differs[id] ? [{ id, label: t(`fields.${id}`), before, after }] : [],
  );
  const early =
    form.expiresOn !== "" &&
    form.receivedOn !== "" &&
    form.expiresOn < form.receivedOn;
  const noDate = differs.expiresOn && !form.expiresOn;

  function save() {
    setTried(true);
    if (
      (!changes.length && !behind.length) ||
      early ||
      noDate ||
      !form.receivedOn ||
      reason === null ||
      (form.unitCost !== null && form.unitCost > MOST_COST)
    )
      return;
    const content = {
      warehouseId,
      lotId: lot.id,
      buildingId: building.id,
      ...(differs.expiresOn ? { expiresOn: form.expiresOn } : {}),
      ...(differs.receivedOn ? { receivedOn: form.receivedOn } : {}),
      ...(differs.supplierName
        ? { supplierName: form.supplierName.trim() }
        : {}),
      ...(differs.supplierLot ? { supplierLot: form.supplierLot.trim() } : {}),
      ...(differs.unitCost ? { unitCost: form.unitCost } : {}),
      reason,
    };
    // The date is on every pallet too: a large lot takes the same change again.
    const parts = inParts(
      lot.pallets
        .filter(({ expiresOn }) => (expiresOn ?? "") !== form.expiresOn)
        .map(({ id }) => id),
    );
    task.run(
      (parts.length ? parts : [[]]).map((ids) => ({ ids, content })),
      eventText(
        differs.expiresOn || behind.length
          ? {
              key: "flows.lotDated",
              values: { lot: code, day: form.expiresOn },
            }
          : { key: "flows.lotCorrected", values: { lot: code } },
      ),
    );
  }
  return (
    <PanelPage
      title={t("title", { lot: code })}
      facts={product.name}
      parent={{ at: "lot", id: lot.id }}
      onSubmit={save}
      foot={<TaskFoot task={task} label={t("save")} />}
    >
      <p className="text-sm text-muted">{t("everywhere")}</p>
      <div className={PAIR}>
        {dated ? (
          <DayField
            label={t("fields.expiresOn")}
            value={form.expiresOn}
            onValueChange={(expiresOn) => change({ expiresOn })}
            error={
              early
                ? errorText("DATE_BEFORE_ARRIVAL", { day: form.receivedOn })
                : tried && noDate
                  ? errorText("DATE_MISSING")
                  : task.errorOf("expiresOn")
            }
          />
        ) : null}
        <DayField
          label={t("fields.receivedOn")}
          value={form.receivedOn}
          max={today}
          onValueChange={(receivedOn) => change({ receivedOn })}
          error={
            tried && !form.receivedOn
              ? errorText("DATE_INVALID")
              : task.errorOf("receivedOn")
          }
        />
        <TextLine
          label={t("fields.supplierName")}
          value={form.supplierName}
          onValueChange={(supplierName) => change({ supplierName })}
          error={task.errorOf("supplierName")}
        />
        <TextLine
          label={t("fields.supplierLot")}
          value={form.supplierLot}
          onValueChange={(supplierLot) => change({ supplierLot })}
          error={task.errorOf("supplierLot")}
        />
        {seesCost ? (
          <NumberBox
            label={t("fields.unitCost")}
            value={form.unitCost}
            whole={false}
            max={MOST_COST}
            unit={t("baht")}
            onChange={(unitCost) => change({ unitCost })}
            error={task.errorOf("unitCost")}
            disabled={task.busy}
          />
        ) : null}
      </div>
      <ReasonChoices
        label={t("why")}
        reasons={LOT_REASONS}
        value={reason}
        onValueChange={setReason}
        error={
          tried && reason === null
            ? errorText("REASON_NEEDED")
            : task.errorOf("reason")
        }
      />
      <section className="space-y-1.5">
        <h3 className="text-sm font-semibold">{t("changes")}</h3>
        {behind.length && !differs.expiresOn ? (
          <Notice
            tone="warning"
            title={t("behind", {
              count: behind.length,
              day: day(was.expiresOn),
            })}
          />
        ) : null}
        {changes.length ? (
          <ChangeList
            label={t("changes")}
            beforeLabel={t("before")}
            afterLabel={t("after")}
            changes={changes}
          />
        ) : behind.length ? null : (
          <p
            className={tried ? "text-sm text-danger" : "text-sm text-muted"}
            role={tried ? "alert" : undefined}
          >
            {errorText("NOTHING_CHANGED")}
          </p>
        )}
      </section>
      <TaskState task={task} />
    </PanelPage>
  );
}
