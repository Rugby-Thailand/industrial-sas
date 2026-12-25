"use client";

import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { ListRow } from "@/components/ui/ListRow";
import { useStockTexts } from "../../data/useStockTexts";
import { useDesk } from "../../desk/DeskContext";
import { daysInStock } from "../../engine";
import { Group } from "../../parts/Group";
import { MOST_AT_ONCE } from "../../parts/inParts";
import { useWords } from "../../parts/useWords";
import { Meter } from "../../parts/Meter";
import { ShowOnMap, type Lit } from "../ShowOnMap";
import { useGo } from "../../parts/useGo";
import type { Rights } from "../../parts/useRights";
import { useSay } from "../useSay";
import type { Steps } from "../useSteps";
import type { WaitingItem } from "../useWaiting";
import { oldest, palletsOf, type PalletGroup } from "../waiting";

/** Products with less than their least stock. */
export function RunningLow({
  items,
  rights,
  steps,
}: {
  readonly items: readonly WaitingItem<"low">[];
  readonly rights: Rights;
  readonly steps: Steps;
}) {
  const t = useTranslations("StockWork.todo");
  const { open } = useDesk();
  const words = useWords();
  const wanted = items.flatMap(({ product, wanted: { pieces } }) =>
    pieces > 0 ? [product.productId] : [],
  );
  return (
    <Group
      title={t("low")}
      items={items}
      keyOf={({ product }) => product.productId}
      actions={
        rights.plan && wanted.length ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={steps.busy}
            onClick={() => steps.askForAll(wanted)}
          >
            {wanted.length > MOST_AT_ONCE
              ? t("askForSome", { count: MOST_AT_ONCE })
              : t("askForAll")}
          </Button>
        ) : null
      }
    >
      {({ product, least, here, coming }) => (
        <ListRow
          title={product.name}
          facts={words.line(
            t("ofLeast", {
              here: words.number(here),
              least: words.number(least),
              unit: product.unit,
            }),
            coming > 0 && t("coming", { amount: words.number(coming) }),
          )}
          value={
            <span className="text-warning">
              {t("tooFew", { amount: words.number(least - here) })}
            </span>
          }
          status={<Meter share={least ? here / least : 1} className="w-20" />}
          onOpen={() => open({ at: "product", id: product.productId })}
        />
      )}
    </Group>
  );
}

export function ExpiringSoon({
  groups,
  lit,
}: {
  readonly groups: readonly PalletGroup[];
  readonly lit: Lit;
}) {
  const t = useTranslations("StockWork.todo");
  const { board } = useDesk();
  const words = useWords();
  const go = useGo();
  return (
    <Group
      title={t("expiring", { days: board.rules.expirySoonDays })}
      meta={words.pallets(palletsOf(groups))}
      items={groups}
      keyOf={({ key }) => key}
      first={3}
      actions={
        <ShowOnMap
          name="expiring"
          lit={lit}
          legend={t("litExpiring")}
          groups={groups}
        />
      }
    >
      {({ pallets }) => {
        const { productId, lot, expires = "" } = pallets[0]!;
        return (
          <ListRow
            title={words.product(productId)}
            facts={words.line(t("lot", { lot }), words.pallets(pallets.length))}
            value={t("inDays", { days: words.daysTo(expires) })}
            onOpen={() =>
              void go.lot(
                productId,
                lot,
                pallets.map(({ id }) => id),
              )
            }
          />
        );
      }}
    </Group>
  );
}

export function OnHold({
  groups,
  rights,
  steps,
  lit,
}: {
  readonly groups: readonly PalletGroup[];
  readonly rights: Rights;
  readonly steps: Steps;
  readonly lit: Lit;
}) {
  const t = useTranslations("StockWork.todo");
  const { board } = useDesk();
  const { reasonText } = useStockTexts();
  const words = useWords();
  const say = useSay();
  return (
    <Group
      title={t("onHold")}
      meta={words.number(palletsOf(groups))}
      items={groups}
      keyOf={({ key }) => key}
      actions={
        <ShowOnMap
          name="hold"
          lit={lit}
          legend={t("litOnHold")}
          groups={groups}
        />
      }
    >
      {({ key, pallets }) => {
        const spots = new Set(
          pallets.flatMap(
            ({ id }) => board.stock.pallets.get(id)?.at.place.code ?? [],
          ),
        );
        return (
          <ListRow
            title={reasonText(key)}
            facts={words.line(
              say.goods(pallets),
              spots.size > 0 && say.spots([...spots]),
            )}
            actions={
              rights.approve ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={steps.busy}
                  aria-label={t("endHoldOf", { reason: reasonText(key) })}
                  onClick={() =>
                    steps.endHold(steps.of(pallets.map(({ id }) => id)))
                  }
                >
                  {t("endHold")}
                </Button>
              ) : null
            }
          />
        );
      }}
    </Group>
  );
}

export function OldStock({
  groups,
  lit,
}: {
  readonly groups: readonly PalletGroup[];
  readonly lit: Lit;
}) {
  const t = useTranslations("StockWork.todo");
  const { board, open, now } = useDesk();
  const words = useWords();
  return (
    <Group
      title={t("old", { days: board.rules.oldDays })}
      meta={words.pallets(palletsOf(groups))}
      items={groups}
      keyOf={({ key }) => key}
      first={3}
      actions={
        <ShowOnMap
          name="old"
          lit={lit}
          legend={t("litOld", { days: board.rules.oldDays })}
          groups={groups}
        />
      }
    >
      {(group) => (
        <ListRow
          title={words.product(group.key)}
          facts={words.pallets(group.pallets.length)}
          value={words.days(daysInStock(oldest(group), now))}
          onOpen={() => open({ at: "product", id: group.key })}
        />
      )}
    </Group>
  );
}
