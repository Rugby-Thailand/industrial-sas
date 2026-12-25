"use client";

import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { CheckboxField } from "@/components/ui/CheckboxControl";
import { Notice } from "@/components/ui/Notice";
import { useCan } from "@/hooks/useCan";
import { deliveryRefs, type DeliveryPage } from "@/lib/convex/stockApi";
import { lotKey } from "../../../../convex/model/stock/receiving";
import { useStockTexts } from "../data/useStockTexts";
import { useDesk } from "../desk/DeskContext";
import { PanelPage } from "../desk/PanelPage";
import { useStockTask } from "../parts/useStockTask";
import { MOST_AT_ONCE } from "../parts/inParts";
import { useWords } from "../parts/useWords";
import { useSecondSave } from "../parts/useSecondSave";
import { useHeld } from "../parts/useHeld";
import { INLINE, TextLine } from "../parts/fields";
import { FormEnd } from "./FormEnd";
import { COMING_IN } from "../parts/address";
import { ReceiveLine } from "./ReceiveLine";
import {
  alignLines,
  ownLotProblem,
  piecesOf,
  refusedOf,
  startLines,
  sumsOf,
  withAnotherLot,
  withSavedDates,
  type CameLine,
  type SavedDates,
} from "./receiveDraft";
import { useLotChecks } from "./useLotChecks";

interface Draft {
  readonly lines: readonly CameLine[];
  readonly note: string;
  /** The same delivery note is right: this is another delivery. */
  readonly separate: boolean;
}

/** Goods come off the truck: one product after the other. */
export function ReceivePage({ live }: { readonly live: DeliveryPage }) {
  const t = useTranslations("StockGoods.receive");
  const words = useWords();
  const { eventText } = useStockTexts();
  const { warehouseId, board, today, open, back, setPicked } = useDesk();
  const mayMove = useCan("stock", "movePallets");
  const mayPlan = useCan("stock", "planWork");
  const [draft, setDraft] = useState<Draft | null>(null);
  const only = useSecondSave();
  const [tried, setTried] = useState(false);
  const task = useStockTask(deliveryRefs.receive, {
    dirty: draft !== null,
    reset: () => setDraft(null),
  });
  const delivery = useHeld(live, task.busy);
  const initial = useMemo<Draft>(
    () => ({ lines: startLines(delivery.lines), note: "", separate: false }),
    [delivery],
  );
  const typed = draft
    ? { ...draft, lines: alignLines(draft.lines, delivery.lines) }
    : initial;
  const [savedDates, setSavedDates] = useState<SavedDates>({});
  const form = { ...typed, lines: withSavedDates(typed.lines, savedDates) };
  const change = (part: Partial<Draft>) => {
    setDraft({ ...typed, ...part });
    task.clear();
  };
  const dueOf = (productId: string) =>
    delivery.lines.find(({ product }) => product.productId === productId)!;

  const sums = sumsOf(
    form.lines,
    delivery.lines,
    board.rules.overReceivePercent,
  );
  const checked = useLotChecks(
    form.lines.filter(
      (line) => line.on && (sums.get(line.key)?.pieces ?? 0) > 0,
    ),
  );
  const problemOf = (line: CameLine) =>
    (sums.get(line.key)?.pieces ?? 0) > 0
      ? (ownLotProblem(line, form.lines, delivery.lines, today) ??
        checked(line.key))
      : null;

  // Only what the server knows: two lines here may disagree about a date.
  const found = form.lines.flatMap((line) => {
    const problem = line.dateTyped ? null : checked(line.key);
    if (problem?.code !== "LOT_OTHER_DATE") return [];
    const { date } = problem.values;
    return date === line.expiresOn ? [] : [[lotKey(line.lot), date] as const];
  });
  if (found.length)
    setSavedDates({ ...savedDates, ...Object.fromEntries(found) });

  const total = [...sums.values()].reduce(
    (sum, { pallets }) => sum + pallets,
    0,
  );
  const tooMany = total > MOST_AT_ONCE;
  const coming = form.lines.filter(
    (line) =>
      line.on && ((sums.get(line.key)?.pieces ?? 0) > 0 || refusedOf(line) > 0),
  );
  const wrong = form.lines.some((line) => {
    if (!line.on) return false;
    const pieces = piecesOf(line, dueOf(line.productId).due);
    return (
      pieces === null ||
      (pieces > 0 && !line.perPallet) ||
      (line.refuse && refusedOf(line) > 0 && !line.refusedReason) ||
      problemOf(line) !== null
    );
  });
  const noteUsed = task.failure?.code === "NOTE_USED";

  function receive(findSpots: boolean) {
    setTried(true);
    if (wrong || tooMany || !coming.length || task.busy) return;
    const note = form.note.trim();
    const sum = (of: (line: CameLine) => number) =>
      coming.reduce((all, line) => all + of(line), 0);
    const apart = sum(({ key }) => sums.get(key)?.extra ?? 0);
    task.send(
      {
        warehouseId,
        deliveryId: delivery.id,
        ...(note ? { deliveryNote: note } : {}),
        ...(form.separate ? { separate: true } : {}),
        lines: coming.map((line) => ({
          productId: line.productId,
          pieces: sums.get(line.key)?.pieces ?? 0,
          piecesPerPallet: line.perPallet ?? 1,
          lot: line.lot.trim(),
          ...(line.expiresOn ? { expiresOn: line.expiresOn } : {}),
          ...(refusedOf(line)
            ? { refused: refusedOf(line), refusedReason: line.refusedReason }
            : {}),
        })),
      },
      eventText({
        key: "flows.received",
        values: {
          from: delivery.supplierName,
          pallets: total,
          pieces: sum(({ key }) => sums.get(key)?.pieces ?? 0) - apart,
          apart,
          refused: sum(refusedOf),
          unit: words.unitOf(coming.map(({ productId }) => productId)),
          reference: note || delivery.reference || delivery.number,
        },
      }),
      ({ palletIds = [] }) => {
        // Too many wait: the new ones are not on the list yet.
        const unlisted = board.unplaced.truncated;
        if (!findSpots || !palletIds.length || unlisted) return back(COMING_IN);
        setPicked(new Set(palletIds));
        open({ at: "batch" }, { replace: true });
      },
    );
  }

  const separate = (
    <CheckboxField
      label={t("separate")}
      checked={form.separate}
      disabled={task.busy}
      // The refusal stays on the page: it is the question to answer.
      onChange={(event) =>
        setDraft({ ...typed, separate: event.target.checked })
      }
    />
  );

  const title = t("title", { from: delivery.supplierName });
  const parent = { at: "delivery", id: delivery.id } as const;
  if (delivery.status !== "EXPECTED")
    return (
      <PanelPage title={title} parent={parent}>
        <Notice
          tone={delivery.status === "REQUESTED" ? "pending" : "neutral"}
          title={t(`cannot.${delivery.status}`, { number: delivery.number })}
          action={
            delivery.status === "REQUESTED" && mayPlan ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => open({ at: "expect", id: delivery.id })}
              >
                {t("markOrdered")}
              </Button>
            ) : undefined
          }
        />
      </PanelPage>
    );
  return (
    <PanelPage
      title={title}
      facts={words.line(
        delivery.reference ?? delivery.number,
        words.day(delivery.expectedOn),
      )}
      parent={parent}
      onSubmit={() => receive(mayMove && !only.isSecond())}
      foot={
        <>
          {mayMove ? (
            <Button
              type="button"
              variant="outline"
              disabled={task.busy}
              onClick={only.press}
            >
              {t("receive")}
            </Button>
          ) : null}
          <Button type="submit" pending={task.busy}>
            {t(mayMove ? "receiveAndPlace" : "receive")}
          </Button>
        </>
      }
    >
      <div className="divide-y divide-border">
        {form.lines.map((line, i) => (
          <ReceiveLine
            key={line.key}
            line={line}
            about={dueOf(line.productId)}
            more={form.lines[i - 1]?.productId === line.productId}
            sum={sums.get(line.key)}
            problem={problemOf(line)}
            tried={tried}
            busy={task.busy}
            isSavedDate={
              line.expiresOn !== "" &&
              savedDates[lotKey(line.lot)] === line.expiresOn
            }
            onChange={(next) =>
              change({
                lines: typed.lines.map((one) =>
                  one.key !== next.key
                    ? one
                    : next.dateTyped
                      ? next
                      : { ...next, expiresOn: one.expiresOn },
                ),
              })
            }
            onAnotherLot={
              form.lines[i + 1]?.productId === line.productId
                ? undefined
                : () =>
                    change({
                      lines: withAnotherLot(typed.lines, dueOf(line.productId)),
                    })
            }
            onRemove={() =>
              change({
                lines: typed.lines.filter(({ key }) => key !== line.key),
              })
            }
          />
        ))}
      </div>
      <TextLine
        className={INLINE}
        label={t("note")}
        value={form.note}
        onValueChange={(note) => change({ note, separate: false })}
        error={noteUsed ? undefined : task.errorOf("deliveryNote")}
      />
      {noteUsed ? (
        <Notice tone="warning" role="alert" title={task.failure!.message}>
          {separate}
        </Notice>
      ) : form.separate ? (
        separate
      ) : null}
      {tooMany ? (
        <Notice
          tone="danger"
          role="alert"
          title={t("tooMany", { count: total, most: MOST_AT_ONCE })}
          body={t("tooManyHelp")}
        />
      ) : null}
      {tried && !coming.length ? (
        <Notice tone="danger" role="alert" title={t("nothing")} />
      ) : null}
      <FormEnd task={noteUsed ? { ...task, failure: undefined } : task} />
    </PanelPage>
  );
}
