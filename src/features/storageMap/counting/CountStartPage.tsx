"use client";

import { useTranslations } from "next-intl";
import { useId, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/FormField";
import { RowList } from "@/components/ui/ListRow";
import { ErrorNotice, Notice } from "@/components/ui/Notice";
import { SelectControl } from "@/components/ui/SelectControl";
import { useCan } from "@/hooks/useCan";
import { useQuery } from "@/lib/convex/react";
import { countRefs } from "@/lib/convex/stockApi";
import {
  COUNT_PART,
  MAX_COUNT_PLACES,
} from "../../../../convex/model/stock/counting";
import { useStockTexts } from "../data/useStockTexts";
import { useStockCommand } from "../data/useStockCommand";
import { useDesk, useMapLayer } from "../desk/DeskContext";
import { PanelPage } from "../desk/PanelPage";
import { Choices } from "../parts/Choices";
import { ProductPicker } from "../parts/ProductPicker";
import { TaskFailure } from "../parts/TaskFoot";
import { TickRow } from "../parts/TickRow";
import { useWords } from "../parts/useWords";
import { COUNTS } from "./CountParts";
import { MainButton } from "../parts/TaskParts";
import { CountSheet } from "./CountSheet";
import {
  areasOf,
  hasStock,
  placesIn,
  SCOPES,
  stockedProducts,
  type Scope,
} from "./scopes";
import { useShowOnce } from "./useShowOnce";
import { inWalkingOrder } from "./walk";

const NOBODY: ReadonlySet<string> = new Set();

/** What to count, and how. The map shows the spots and takes more of them. */
export function CountStartPage({
  id: product,
}: {
  readonly id?: string | undefined;
}) {
  const t = useTranslations("StockCounting.start");
  const words = useWords();
  const { errorText } = useStockTexts();
  const { board, building, warehouseId, chosen, setChosen, open } = useDesk();
  const { places, byCode } = board.stock;
  const { rules } = board;
  const mayShowNumber = useCan("stock", "approveStock");
  const areaId = useId();
  const answer = useQuery(countRefs.due, {
    warehouseId,
    buildingId: building.id,
  });
  const dueValue = (answer?.ok && answer.value) || undefined;
  const due = useMemo(() => {
    const { due: all = [], longest = [] } = dueValue ?? {};
    const first = all.length > longest.length ? longest : all;
    return new Set<string>(
      first.map(({ placeId }: { placeId: string }) => placeId),
    );
  }, [dueValue]);

  const [picked, setPicked] = useState<Scope | null>(
    product ? "PRODUCT" : chosen.size ? "PICKED" : null,
  );
  const scope =
    picked ?? (dueValue === undefined || due.size ? "DUE" : "BUILDING");
  const areas = useMemo(() => areasOf(places), [places]);
  const [ownArea, setArea] = useState<string | null>(null);
  const area = ownArea ?? areas.keys().next().value ?? null;
  const [productId, setProductId] = useState<string | null>(product ?? null);
  const [ownBlind, setBlind] = useState(rules.blindCounts);
  // The number stays hidden for somebody who may not see it.
  const blind = ownBlind || (rules.blindCounts && !mayShowNumber);
  const [still, setStill] = useState(true);
  const [tried, setTried] = useState(false);
  const [sheet, setSheet] = useState(false);
  /** A large count that was refused half way goes on with what is left. */
  const [begun, setBegun] = useState<{ id: string; places: number } | null>(
    null,
  );
  const command = useStockCommand(countRefs.start);

  const all = useMemo(
    () =>
      placesIn(places, { scope, picked: chosen, due, area, productId }).map(
        ({ place }) => place,
      ),
    [places, scope, chosen, due, area, productId],
  );
  const { counting } = board.marks;
  const busy = useMemo(
    () => new Set<string>(counting.map(({ placeId }) => placeId)),
    [counting],
  );
  const free = useMemo(
    () => all.filter(({ id }) => !busy.has(id)).map(({ code }) => code),
    [all, busy],
  );
  const taken = all.length - free.length;
  const codes = useMemo(
    () =>
      inWalkingOrder(board.layout, free).slice(
        0,
        MAX_COUNT_PLACES - (begun?.places ?? 0),
      ),
    [board.layout, free, begun],
  );
  const lit = useMemo(() => all.map(({ code }) => code), [all]);
  useShowOnce(
    lit,
    scope === "PICKED" ? "picked" : `${scope} ${area} ${productId}`,
  );

  const choose = (next: Scope) => {
    setPicked(next);
    setBegun(null);
    setTried(false);
    command.clear();
  };
  const legend = t("legend");
  useMapLayer(
    useMemo(() => {
      const idsOf = (some: readonly string[]) =>
        some.flatMap((code) => byCode.get(code)?.place.id ?? []);
      /** What was lit, and these spots too or no longer. */
      const change = (ids: readonly string[], add: boolean) => {
        const next = new Set(idsOf(lit));
        for (const id of ids) if (!next.delete(id) || add) next.add(id);
        setChosen(next);
        setPicked("PICKED");
        setBegun(null);
      };
      return {
        filter: { places: new Set(lit) },
        ...(scope === "PICKED" ? { selected: lit } : { selected: [] }),
        legend,
        onPick(
          code: string | null,
          pick: { readonly codes: readonly string[] },
        ) {
          if (code !== null)
            change(idsOf(pick.codes.length ? pick.codes : [code]), false);
          return true;
        },
        onSelectArea(some: readonly string[]) {
          change(idsOf(some), true);
          return true;
        },
      };
    }, [byCode, lit, scope, legend, setChosen]),
  );

  const stocked = useMemo(() => stockedProducts(places), [places]);
  const used = useMemo(() => places.filter(hasStock).length, [places]);
  const helpOf: Readonly<Record<Scope, string | undefined>> = {
    PICKED: chosen.size ? words.spots(chosen.size) : t("scope.pickHelp"),
    DUE:
      dueValue === undefined
        ? undefined
        : due.size === 0
          ? t("scope.noneDue")
          : due.size < dueValue.due.length
            ? t("scope.longest", {
                count: due.size,
                total: dueValue.due.length,
              })
            : words.spots(due.size),
    AREA: undefined,
    PRODUCT: undefined,
    BUILDING: words.spots(used),
  };

  function start() {
    setTried(true);
    if (!codes.length || command.busy) return;
    const one = scope === "PICKED" && codes.length === 1 && !begun;
    const name = one
      ? codes[0]
      : scope === "AREA"
        ? area
        : scope === "PRODUCT" && productId
          ? words.product(productId)
          : null;
    const about = {
      kind: one ? ("PLACE" as const) : scope,
      ...(name ? { name } : {}),
    };
    const ids = codes.flatMap((code) => byCode.get(code)?.place.id ?? []);
    const next = (from: number, running: typeof begun) => {
      const content = {
        warehouseId,
        buildingId: building.id,
        scope: about,
        locationIds: ids.slice(from, from + COUNT_PART),
        blind,
        still,
        ...(running ? { countId: running.id } : {}),
      };
      // The first spot says that it started. On a phone a message would take
      // the room to count it.
      command.run(content, ({ documentId }) => {
        if (from + COUNT_PART < ids.length) {
          const now = {
            id: documentId,
            places: (running?.places ?? 0) + COUNT_PART,
          };
          setBegun(now);
          next(from + COUNT_PART, now);
        } else
          command.complete(() => {
            setChosen(NOBODY);
            open({ at: "count", id: documentId }, { replace: true });
          });
      });
    };
    next(0, begun);
  }

  return (
    <PanelPage
      title={t("title")}
      parent={COUNTS}
      onSubmit={start}
      foot={
        <>
          <Button
            type="button"
            variant="outline"
            className="min-w-fit"
            disabled={!codes.length}
            onClick={() => setSheet(true)}
          >
            {t("print")}
          </Button>
          <MainButton busy={command.busy}>
            {t("go", { count: codes.length })}
          </MainButton>
        </>
      }
    >
      <Choices
        label={t("what")}
        value={scope}
        options={SCOPES.map((value) => ({
          value,
          label: t(`scope.${value}`),
          help: helpOf[value],
          disabled: value === "DUE" && dueValue !== undefined && !due.size,
        }))}
        onValueChange={choose}
      />
      {scope === "AREA" ? (
        <FormField id={areaId} label={t("area")}>
          {(control) => (
            <SelectControl
              id={control.id}
              value={area ?? ""}
              options={[...areas].map(([name, count]) => ({
                value: name,
                label: t("areaSpots", { area: name, count }),
              }))}
              onValueChange={(next) => {
                setArea(next);
                choose("AREA");
              }}
              placeholder={t("area")}
              emptyLabel={t("noStock")}
              size="compact"
            />
          )}
        </FormField>
      ) : scope === "PRODUCT" ? (
        <ProductPicker
          label={t("product")}
          value={productId}
          onValueChange={(next) => {
            setProductId(next);
            choose("PRODUCT");
          }}
          only={({ id }) => stocked.has(id)}
          factsOf={({ id, sku }) =>
            words.line(sku, words.spots(stocked.get(id) ?? 0))
          }
        />
      ) : null}
      <section aria-label={t("how")} className="space-y-1.5">
        <h3 className="text-sm leading-5 font-semibold">{t("how")}</h3>
        <RowList>
          <TickRow
            title={t("blind")}
            facts={t(
              rules.blindCounts && !mayShowNumber ? "blindFixed" : "blindHelp",
            )}
            checked={blind}
            disabled={rules.blindCounts && !mayShowNumber}
            onCheckedChange={setBlind}
          />
          <TickRow
            title={t("still")}
            facts={t("stillHelp")}
            checked={still}
            onCheckedChange={setStill}
          />
        </RowList>
      </section>
      {taken > 0 ? (
        <Notice tone="accent" title={t("taken", { count: taken })} />
      ) : null}
      {free.length > codes.length ? (
        <Notice
          tone="accent"
          title={t("most", { most: MAX_COUNT_PLACES })}
          body={t("mostHelp")}
        />
      ) : null}
      {tried && !codes.length ? (
        <ErrorNotice message={errorText("NOTHING_TO_COUNT")} />
      ) : null}
      <TaskFailure task={command} />
      {sheet ? (
        <CountSheet
          codes={codes}
          blind={blind}
          onDone={() => setSheet(false)}
        />
      ) : null}
    </PanelPage>
  );
}
