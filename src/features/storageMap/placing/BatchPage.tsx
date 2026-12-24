"use client";

import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { ListRow } from "@/components/ui/ListRow";
import { palletRefs } from "@/lib/convex/stockApi";
import { useStockTexts } from "../data/useStockTexts";
import type { Board } from "../data/useBoard";
import { useDesk, useMapLayer } from "../desk/DeskContext";
import type { MapLayer } from "../desk/mapLayers";
import { PanelPage } from "../desk/PanelPage";
import { HOME } from "../desk/pages";
import { Group } from "../parts/Group";
import { TaskFoot } from "../parts/TaskFoot";
import { useWords } from "../parts/useWords";
import {
  batchGroups,
  groupParts,
  pinsOf,
  stillFits,
  type BatchGroup,
  type Pin,
} from "./plan";
import { PlaceChoice, useChoiceFacts } from "./PlaceChoice";
import { Hint, MainButton, TaskState, useSaid } from "../parts/TaskParts";
import { useHeldDesk, useParts } from "../parts/useParts";
import { conditionReader, usePlaceChoice } from "./usePlaceChoice";

/**
 * The groups with their spots. They stay as the person saw them, also when
 * something else in the building moves, until a spot has no room any more.
 */
function useGroups(
  board: Board,
  picked: ReadonlySet<string>,
  pins: readonly Pin[],
) {
  const { stock, unplaced, products, rules } = board;
  /** Only the ticked ones, also when somebody else puts the last one away. */
  const [some] = useState(() =>
    unplaced.waiting.some((pallet) => picked.has(pallet.id)),
  );
  const waiting = useMemo(
    () =>
      some
        ? unplaced.waiting.filter((pallet) => picked.has(pallet.id))
        : unplaced.waiting,
    [unplaced.waiting, picked, some],
  );
  const measured = waiting.filter((pallet) => pallet.h !== null);
  const conditionOf = conditionReader(products);
  const key = measured.map(({ id, rev }) => `${id}:${rev}`).join();
  const make = (kept: readonly BatchGroup[]) => ({
    key,
    pins,
    places: stock.places,
    groups: batchGroups(
      stock.places,
      measured,
      conditionOf,
      rules.suggest,
      // One change must not send the other groups somewhere else.
      [...pins, ...pinsOf(kept)],
    ),
  });
  const [plan, setPlan] = useState(() => make([]));
  const outdated =
    plan.key !== key ||
    plan.pins !== pins ||
    (plan.places !== stock.places &&
      (plan.groups.some((group) => !group.to) ||
        !stillFits(plan.groups, stock.byId, conditionOf)));
  if (outdated) setPlan(make(plan.groups));
  return {
    groups: plan.groups,
    unmeasured: waiting.length - measured.length,
    some,
  };
}

/** A spot for every pallet that waits, one group per spot. */
export function BatchPage({
  change,
}: {
  readonly change?: string | undefined;
}) {
  const task = useParts(palletRefs.putAwayMany);
  const { board, picked } = useHeldDesk(task.busy);
  const [pins, setPins] = useState<readonly Pin[]>([]);
  const found = useGroups(board, picked, pins);
  const { groups } = found;
  const { back } = useDesk();
  const changing =
    change === undefined
      ? undefined
      : groups.find((group) => group.pallets.some(({ id }) => id === change));
  if (changing)
    return (
      <Change
        key="change"
        board={board}
        group={changing}
        groups={groups}
        onChosen={(placeId) => {
          const palletIds = new Set<string>(
            changing.pallets.map((pallet) => pallet.id),
          );
          setPins([
            ...pins.filter(
              (pin) => ![...pin.palletIds].some((id) => palletIds.has(id)),
            ),
            { palletIds, placeId },
          ]);
          back({ at: "batch" });
        }}
      />
    );
  return <List key="list" task={task} {...found} />;
}

function List({
  task,
  groups,
  unmeasured,
  some,
}: ReturnType<typeof useGroups> & {
  readonly task: ReturnType<typeof useParts<typeof palletRefs.putAwayMany>>;
}) {
  const t = useTranslations("StockPlacing.batch");
  const choice = useTranslations("StockPlacing.choice");
  const words = useWords();
  const said = useSaid();
  const { eventText } = useStockTexts();
  const { board, building, warehouseId, open, setPicked } = useDesk();
  const placed = groups.filter((group) => group.to !== null);
  const pallets = placed.flatMap((group) => group.pallets);
  const layer = useMemo((): MapLayer => {
    const byCode = new Map(
      groups.flatMap((group) =>
        group.to ? [[group.to.place.code, group.pallets[0]!.id] as const] : [],
      ),
    );
    return {
      filter: { places: new Set(byCode.keys()) },
      selected: [...byCode.keys()],
      legend: t("legend"),
      onPick(code) {
        const first = code === null ? undefined : byCode.get(code);
        if (first === undefined) return code === null;
        open({ at: "batch", tab: first });
        return true;
      },
    };
  }, [groups, t, open]);
  useMapLayer(layer);

  const addSize = () => {
    if (!some)
      setPicked(
        new Set(
          board.unplaced.waiting
            .filter((pallet) => pallet.h === null)
            .map((pallet) => pallet.id),
        ),
      );
    open({ at: "size" });
  };
  const missing = unmeasured ? (
    <Hint
      text={t("unmeasured", { count: unmeasured })}
      action={t("addSize")}
      onAction={addSize}
    />
  ) : null;
  if (!groups.length)
    return (
      <PanelPage title={t("title")} parent={HOME}>
        {missing ?? <EmptyState title={t("none")} body={t("noneHint")} />}
      </PanelPage>
    );
  const reserve = () => {
    if (!pallets.length) return;
    const spots = placed.map((group) => group.to!.place.code);
    task.run(
      groupParts(
        placed.map((group) => ({
          locationId: group.to!.place.id,
          palletIds: group.pallets.map((pallet) => pallet.id),
        })),
      ).map((part) => ({
        ids: part.flatMap((group) => group.palletIds),
        content: { warehouseId, buildingId: building.id, groups: part },
      })),
      eventText({
        key: "pallets.reserved",
        values: { ...said(pallets), places: spots.length, place: spots[0]! },
      }),
    );
  };
  return (
    <PanelPage
      title={t("title")}
      facts={t("facts", { count: pallets.length, spots: placed.length })}
      parent={HOME}
      onSubmit={reserve}
      foot={
        <TaskFoot
          task={task}
          disabled={!pallets.length}
          label={t("reserve", { count: pallets.length })}
        />
      }
    >
      {missing}
      <Group
        title={t("groups")}
        meta={null}
        items={groups}
        first={30}
        keyOf={(group) => group.pallets[0]!.id}
      >
        {(group: BatchGroup) => {
          const title = t("group", {
            count: group.pallets.length,
            product: words.product(group.productId),
          });
          const change = t(group.to ? "change" : "seeWhy");
          return (
            <ListRow
              title={title}
              facts={
                group.to
                  ? words.line(
                      t("to", { spot: group.to.place.code }),
                      group.byHand
                        ? choice("yours")
                        : group.why && choice(`why.${group.why}`),
                    )
                  : t("noSpot")
              }
              actions={
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={task.busy}
                  aria-label={`${change}: ${title}`}
                  onClick={() =>
                    open({ at: "batch", tab: group.pallets[0]!.id })
                  }
                >
                  {change}
                </Button>
              }
            />
          );
        }}
      </Group>
      {board.unplaced.truncated && !some ? (
        <p className="text-xs leading-4 text-muted">
          {t("truncated", { count: board.unplaced.waiting.length })}
        </p>
      ) : null}
      <p className="text-xs leading-4 text-muted">{t("hint")}</p>
      <TaskState task={task} />
    </PanelPage>
  );
}

/** Another spot for one group. */
function Change({
  board,
  group,
  groups,
  onChosen,
}: {
  readonly board: Board;
  readonly group: BatchGroup;
  readonly groups: readonly BatchGroup[];
  readonly onChosen: (placeId: string) => void;
}) {
  const t = useTranslations("StockPlacing.batch");
  const factsOf = useChoiceFacts();
  const taken = useMemo(
    () =>
      new Set(
        groups.flatMap((other) =>
          other !== group && other.to ? [other.to.place.id] : [],
        ),
      ),
    [groups, group],
  );
  const choice = usePlaceChoice({
    board,
    pallets: group.pallets,
    start: group.to?.place.id,
    taken,
  });
  const { chosen } = choice;
  const use = () => {
    if (chosen) onChosen(chosen.state.place.id);
  };
  return (
    <PanelPage
      title={t("changeTitle", { count: group.pallets.length })}
      facts={factsOf(group.pallets)}
      parent={{ at: "batch" }}
      onSubmit={use}
      foot={
        chosen ? (
          <MainButton busy={false}>
            {t("use", { spot: chosen.state.place.code })}
          </MainButton>
        ) : null
      }
    >
      <PlaceChoice
        choice={choice}
        board={board}
        pallets={group.pallets}
        restGoes="elsewhere"
      />
    </PanelPage>
  );
}
