"use client";

import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { ListRow } from "@/components/ui/ListRow";
import { StatusBadge } from "@/components/ui/StatusBadge";
import {
  conditionKey,
  needsCare,
} from "../../../../../convex/model/stock/board";
import { useDesk } from "../../desk/DeskContext";
import { Group } from "../../parts/Group";
import { useWords } from "../../parts/useWords";
import { useStockTexts } from "../../data/useStockTexts";
import { ShowOnMap, type Lit } from "../ShowOnMap";
import { SpotLink } from "../../parts/SpotLink";
import { useGo } from "../../parts/useGo";
import type { Rights } from "../../parts/useRights";
import { useSay } from "../useSay";
import type { Steps } from "../useSteps";
import type { WaitingItem } from "../useWaiting";
import { palletsOf, type PalletGroup, type ReservedGroup } from "../waiting";

const idsOf = ({ pallets }: PalletGroup) => pallets.map(({ id }) => id);

/** Ordered goods that should come today, or should have come. */
export function DeliveriesDue({
  items,
  rights,
}: {
  readonly items: readonly WaitingItem<"deliveries">[];
  readonly rights: Rights;
}) {
  const t = useTranslations("StockWork.todo");
  const { open } = useDesk();
  const words = useWords();
  const say = useSay();
  return (
    <Group
      title={t("deliveries")}
      items={items}
      keyOf={({ id }) => id}
      first={3}
    >
      {({ id, number, supplierName, reference, expectedOn, late, lines }) => (
        <ListRow
          title={supplierName || t("delivery", { number })}
          facts={words.line(
            reference ?? number,
            say.names(
              lines
                .filter(({ due }) => due > 0)
                .map(({ product, due }) =>
                  t("shortPieces", {
                    count: due,
                    product: product.name,
                    unit: product.unit,
                  }),
                ),
            ),
          )}
          status={
            late ? (
              <StatusBadge
                compact
                tone="warning"
                label={t("late", { days: -words.daysTo(expectedOn) })}
              />
            ) : null
          }
          onOpen={() => open({ at: "delivery", id })}
          actions={
            rights.goods ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => open({ at: "receive", id })}
              >
                {t("receive")}
              </Button>
            ) : null
          }
        />
      )}
    </Group>
  );
}

/** Pallets another building sent here. */
export function OnTheWay({
  items,
  rights,
}: {
  readonly items: readonly WaitingItem<"coming">[];
  readonly rights: Rights;
}) {
  const t = useTranslations("StockWork.todo");
  const { open } = useDesk();
  const words = useWords();
  return (
    <Group title={t("onTheWay")} items={items} keyOf={({ id }) => id} first={3}>
      {({ id, number, from, reference, sentAt, pallets }) => (
        <ListRow
          title={t("from", { building: from?.name ?? "" })}
          facts={words.line(
            words.pallets(pallets.length),
            t("sentAt", { when: words.moment(sentAt) }),
            reference ?? number,
          )}
          actions={
            rights.goods ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => open({ at: "arrive", id })}
              >
                {t("arrived")}
              </Button>
            ) : null
          }
        />
      )}
    </Group>
  );
}

export function NeedSpot({
  groups,
  rights,
}: {
  readonly groups: readonly PalletGroup[];
  readonly rights: Rights;
}) {
  const t = useTranslations("StockWork.todo");
  const { board } = useDesk();
  const words = useWords();
  const go = useGo();
  return (
    <Group
      title={t("needSpot")}
      meta={words.number(palletsOf(groups))}
      items={groups}
      keyOf={({ key }) => key}
      actions={
        rights.move && groups.length > 1 ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => go.withPallets({ at: "batch" }, [])}
          >
            {t("findSpots")}
          </Button>
        ) : null
      }
    >
      {(group) => {
        const needs = conditionKey(board.products.get(group.key)?.condition);
        const [only] = group.pallets;
        return (
          <ListRow
            title={words.product(group.key)}
            facts={words.line(
              words.pallets(group.pallets.length),
              needsCare(needs) &&
                t("needs", { condition: words.condition(needs) }),
            )}
            {...(group.pallets.length === 1 && only
              ? { onOpen: () => go.pallet(only.id) }
              : {})}
            actions={
              rights.move ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  aria-label={t("chooseSpotFor", {
                    product: words.product(group.key),
                  })}
                  onClick={() => go.withPallets({ at: "put" }, idsOf(group))}
                >
                  {t("chooseSpot")}
                </Button>
              ) : null
            }
          />
        );
      }}
    </Group>
  );
}

export function NeedSize({
  groups,
  rights,
}: {
  readonly groups: readonly PalletGroup[];
  readonly rights: Rights;
}) {
  const t = useTranslations("StockWork.todo");
  const words = useWords();
  const go = useGo();
  return (
    <Group
      title={t("needSize")}
      meta={words.number(palletsOf(groups))}
      items={groups}
      keyOf={({ key }) => key}
    >
      {(group) => {
        const [only] = group.pallets;
        return (
          <ListRow
            title={words.product(group.key)}
            facts={words.pallets(group.pallets.length)}
            {...(group.pallets.length === 1 && only
              ? { onOpen: () => go.pallet(only.id) }
              : {})}
            actions={
              rights.move ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  aria-label={t("addSizeOf", {
                    product: words.product(group.key),
                  })}
                  onClick={() => go.withPallets({ at: "size" }, idsOf(group))}
                >
                  {t("addSize")}
                </Button>
              ) : null
            }
          />
        );
      }}
    </Group>
  );
}

/** A spot is kept, but the pallets are not on it yet. */
export function Reserved({
  groups,
  rights,
  steps,
  lit,
}: {
  readonly groups: readonly ReservedGroup[];
  readonly rights: Rights;
  readonly steps: Steps;
  readonly lit: Lit;
}) {
  const t = useTranslations("StockWork.todo");
  const words = useWords();
  const say = useSay();
  return (
    <Group
      title={t("reserved")}
      meta={words.number(palletsOf(groups))}
      items={groups}
      keyOf={({ key }) => key}
      actions={
        <ShowOnMap
          name="reserved"
          lit={lit}
          legend={t("litReserved")}
          groups={groups}
        />
      }
    >
      {(group) => {
        const { code, id } = group.place.place;
        return (
          <ListRow
            title={<SpotLink id={id} code={code} />}
            facts={say.goods(group.pallets)}
            actions={
              rights.move ? (
                <>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={steps.busy}
                    aria-label={t("releaseIn", { spot: code })}
                    onClick={() => steps.release(steps.of(idsOf(group)))}
                  >
                    {t("release")}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={steps.busy}
                    aria-label={t("placedIn", { spot: code })}
                    onClick={() => steps.confirm(steps.of(idsOf(group)))}
                  >
                    {t("placed")}
                  </Button>
                </>
              ) : null
            }
          />
        );
      }}
    </Group>
  );
}

/** Came with a delivery, but does not count as stock until somebody decides. */
export function KeptApart({
  items,
  rights,
}: {
  readonly items: readonly WaitingItem<"keptApart">[];
  readonly rights: Rights;
}) {
  const t = useTranslations("StockWork.todo");
  const { open } = useDesk();
  const { reasonText } = useStockTexts();
  const words = useWords();
  return (
    <Group
      title={t("keptApart")}
      items={items}
      keyOf={({ id }) => id}
      first={3}
    >
      {({ id, product, pieces, supplierName, reason }) => (
        <ListRow
          title={product.name}
          facts={words.line(
            `${words.number(pieces)} ${product.unit}`,
            supplierName,
            reasonText(reason),
          )}
          actions={
            rights.approve ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                aria-label={t("decideOn", { product: product.name })}
                onClick={() => open({ at: "kept", id })}
              >
                {t("decide")}
              </Button>
            ) : null
          }
        />
      )}
    </Group>
  );
}
