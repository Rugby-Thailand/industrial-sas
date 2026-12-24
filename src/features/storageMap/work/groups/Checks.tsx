"use client";

import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { ListRow } from "@/components/ui/ListRow";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { useStockTexts } from "../../data/useStockTexts";
import { useDesk } from "../../desk/DeskContext";
import { Group } from "../../parts/Group";
import { useWords } from "../../parts/useWords";
import { RemoveMissing } from "../RemoveMissing";
import { ShowOnMap, type Lit } from "../ShowOnMap";
import { SpotLink, TextLink } from "../../parts/SpotLink";
import { useGo } from "../../parts/useGo";
import type { Rights } from "../../parts/useRights";
import { useSay } from "../useSay";
import type { Steps } from "../useSteps";
import type { WaitingItem } from "../useWaiting";
import { palletsOf, type BoardWork, type PalletGroup } from "../waiting";
import type { StockUnplaced } from "@/lib/convex/stockApi";

/** Counts that run, and counts somebody has to approve. */
export function Counts({
  items,
  rights,
}: {
  readonly items: readonly WaitingItem<"counts">[];
  readonly rights: Rights;
}) {
  const t = useTranslations("StockWork.todo");
  const { open } = useDesk();
  const words = useWords();
  return (
    <Group title={t("counts")} items={items} keyOf={({ id }) => id}>
      {(count) => {
        const { id, number, status, by, places, counted } = count;
        const review = status === "REVIEW";
        const missing = count.missing ?? 0;
        const found = count.found ?? 0;
        return (
          <ListRow
            title={t("count", { number })}
            facts={
              review
                ? words.line(
                    t("countedBy", { person: by.name }),
                    missing > 0 && t("missing", { count: missing }),
                    found > 0 && t("found", { count: found }),
                    missing + found === 0 && t("noDifference"),
                  )
                : words.line(
                    t("counted", { counted, places }),
                    by.name,
                    count.still && t("still"),
                  )
            }
            actions={
              review ? (
                rights.approve ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => open({ at: "countReview", id })}
                  >
                    {t("review")}
                  </Button>
                ) : (
                  <StatusBadge
                    compact
                    tone="pending"
                    label={t("waitsForApproval")}
                  />
                )
              ) : rights.count ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => open({ at: "count", id })}
                >
                  {counted ? t("continueCount") : t("startCount")}
                </Button>
              ) : null
            }
          />
        );
      }}
    </Group>
  );
}

/** One row for all of them: they are checked together on their own page. */
export function Expired({
  groups,
  lit,
}: {
  readonly groups: readonly PalletGroup[];
  readonly lit: Lit;
}) {
  const t = useTranslations("StockWork.todo");
  const { open } = useDesk();
  const words = useWords();
  const say = useSay();
  const lots = groups.map(({ pallets }) => pallets[0]?.lot ?? "");
  return (
    <Group
      title={t("expired")}
      meta={words.pallets(palletsOf(groups))}
      items={groups.length ? [groups] : []}
      keyOf={() => "expired"}
      actions={
        <ShowOnMap
          name="expired"
          lit={lit}
          legend={t("litExpired")}
          groups={groups}
        />
      }
    >
      {() => (
        <ListRow
          title={say.names(lots)}
          facts={t("expiredHint")}
          actions={
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => open({ at: "expired" })}
            >
              {t("checkLots")}
            </Button>
          }
        />
      )}
    </Group>
  );
}

export function Reported({
  items,
  rights,
}: {
  readonly items: readonly WaitingItem<"problems">[];
  readonly rights: Rights;
}) {
  const t = useTranslations("StockWork.todo");
  const { open } = useDesk();
  const { reasonText } = useStockTexts();
  const go = useGo();
  return (
    <Group title={t("reported")} items={items} keyOf={({ id }) => id} first={3}>
      {({ id, reason, text, pallet, place, by }) => (
        <ListRow
          title={
            text
              ? t("why", { reason: reasonText(reason), text })
              : reasonText(reason)
          }
          facts={
            <span className="inline-flex flex-wrap gap-x-1.5">
              {pallet ? (
                <TextLink onClick={() => go.pallet(pallet.id)}>
                  {pallet.code}
                </TextLink>
              ) : null}
              {place ? <SpotLink id={place.id} code={place.code} /> : null}
              <span>{t("by", { person: by.name })}</span>
            </span>
          }
          actions={
            rights.approve ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => open({ at: "settle", id })}
              >
                {t("settle")}
              </Button>
            ) : null
          }
        />
      )}
    </Group>
  );
}

export function DueForCount({
  work,
  rights,
  lit,
}: {
  readonly work: Pick<BoardWork, "due" | "longest">;
  readonly rights: Rights;
  readonly lit: Lit;
}) {
  const t = useTranslations("StockWork.todo");
  const words = useWords();
  const say = useSay();
  const go = useGo();
  const { due, longest } = work;
  const placeIds = longest.map(({ placeId }) => placeId);
  const never = due.some(({ days }) => days === null);
  const most = Math.max(0, ...due.map(({ days }) => days ?? 0));
  return (
    <Group
      title={t("due")}
      meta={words.spots(due.length)}
      items={due.length ? [due] : []}
      keyOf={() => "due"}
      actions={<ShowDue due={due} lit={lit} legend={t("litDue")} />}
    >
      {() => (
        <ListRow
          title={say.spots([
            ...placeIds.map(words.place),
            // Only their number is said.
            ...due.slice(placeIds.length).map(({ placeId }) => placeId),
          ])}
          facts={never ? t("neverCounted") : t("longestAgo", { days: most })}
          actions={
            rights.count ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => go.withSpots({ at: "countStart" }, placeIds)}
              >
                {t("countSpots", { count: placeIds.length })}
              </Button>
            ) : null
          }
        />
      )}
    </Group>
  );
}
function ShowDue({
  due,
  lit,
  legend,
}: {
  readonly due: BoardWork["due"];
  readonly lit: Lit;
  readonly legend: string;
}) {
  const placeIds = useMemo(() => due.map(({ placeId }) => placeId), [due]);
  return <ShowOnMap name="due" lit={lit} legend={legend} placeIds={placeIds} />;
}

type Lost = StockUnplaced["missing"][number];

/** Pallets a count did not find. */
export function Missing({
  pallets,
  rights,
  steps,
}: {
  readonly pallets: readonly Lost[];
  readonly rights: Rights;
  readonly steps: Steps;
}) {
  const t = useTranslations("StockWork.todo");
  const { open } = useDesk();
  const words = useWords();
  const go = useGo();
  const [removing, setRemoving] = useState<Lost | null>(null);
  return (
    <>
      <Group
        title={t("notFound")}
        items={pallets}
        keyOf={({ id }) => id}
        first={3}
      >
        {(pallet) => (
          <ListRow
            title={pallet.code}
            facts={words.line(
              words.product(pallet.productId),
              pallet.lastPlaceId !== undefined &&
                t("lastIn", { spot: words.place(pallet.lastPlaceId) }),
            )}
            onOpen={() => go.pallet(pallet.id)}
            footer={
              <div className="flex flex-wrap justify-end gap-2 empty:hidden">
                {rights.approve ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    aria-label={t("removeOne", { pallet: pallet.code })}
                    onClick={() => setRemoving(pallet)}
                  >
                    {t("remove")}
                  </Button>
                ) : null}
                {rights.move ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    aria-label={t("foundOne", { pallet: pallet.code })}
                    onClick={() => open({ at: "found", id: pallet.id })}
                  >
                    {t("foundIt")}
                  </Button>
                ) : null}
              </div>
            }
          />
        )}
      </Group>
      <RemoveMissing
        pallet={removing}
        steps={steps}
        onClose={() => setRemoving(null)}
      />
    </>
  );
}
