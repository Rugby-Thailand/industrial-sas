"use client";

import { ClipboardCheck, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/IconButton";
import { ListRow } from "@/components/ui/ListRow";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { useStockTexts } from "../../data/useStockTexts";
import { useDesk } from "../../desk/DeskContext";
import { Group } from "../../parts/Group";
import { Late } from "../../parts/Late";
import { Person } from "../../parts/Person";
import { Ring } from "../../parts/Ring";
import { useWords } from "../../parts/useWords";
import { RemoveMissing } from "../../parts/RemoveMissing";
import { SpotLink, TextLink } from "../../parts/SpotLink";
import { useGo } from "../../parts/useGo";
import type { Rights } from "../../parts/useRights";
import { useSay } from "../useSay";
import { useStartCount } from "../../parts/useStartCount";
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
            leading={
              <Ring share={review ? 1 : places ? counted / places : 0}>
                {review ? <ClipboardCheck /> : `${counted}/${places}`}
              </Ring>
            }
            title={t("count", { number })}
            facts={
              <span className="flex items-center gap-1.5">
                <Person
                  name={by.name}
                  said={t("countedBy", { person: by.name })}
                />
                {review
                  ? words.line(
                      missing > 0 && t("missing", { count: missing }),
                      found > 0 && t("found", { count: found }),
                      missing + found === 0 && t("noDifference"),
                    )
                  : words.spots(places)}
              </span>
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
}: {
  readonly groups: readonly PalletGroup[];
}) {
  const t = useTranslations("StockWork.todo");
  const { open } = useDesk();
  const words = useWords();
  const say = useSay();
  const lots = groups.map(({ pallets }) => pallets[0]?.lot ?? "");
  return (
    <Group
      title={t("expired")}
      meta={null}
      items={groups.length ? [groups] : []}
      keyOf={() => "expired"}
    >
      {() => (
        <ListRow
          title={say.names(lots)}
          facts={<Late>{words.pallets(palletsOf(groups))}</Late>}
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
    <Group title={t("reported")} items={items} keyOf={({ id }) => id}>
      {({ id, reason, text, pallet, place, by }) => (
        <ListRow
          title={
            text
              ? t("why", { reason: reasonText(reason), text })
              : reasonText(reason)
          }
          facts={
            <span className="inline-flex flex-wrap items-center gap-x-1.5">
              <Person name={by.name} said={t("by", { person: by.name })} />
              {pallet ? (
                <TextLink onClick={() => go.pallet(pallet.id)}>
                  {pallet.code}
                </TextLink>
              ) : null}
              {place ? <SpotLink id={place.id} code={place.code} /> : null}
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
}: {
  readonly work: Pick<BoardWork, "due" | "longest">;
  readonly rights: Rights;
}) {
  const t = useTranslations("StockWork.todo");
  const words = useWords();
  const count = useStartCount();
  const { due, longest } = work;
  const placeIds = longest.map(({ placeId }) => placeId);
  const never = due.some(({ days }) => days === null);
  const most = Math.max(0, ...due.map(({ days }) => days ?? 0));
  return (
    <Group
      title={t("due")}
      meta={null}
      items={due.length ? [due] : []}
      keyOf={() => "due"}
    >
      {() => (
        <ListRow
          title={words.spots(due.length)}
          facts={never ? t("neverCounted") : t("longestAgo", { days: most })}
          actions={
            rights.count ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={count.busy}
                onClick={() => count.startDue(placeIds)}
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

type Lost = StockUnplaced["missing"][number];

/** Pallets a count did not find. */
export function Missing({
  pallets,
  rights,
}: {
  readonly pallets: readonly Lost[];
  readonly rights: Rights;
}) {
  const t = useTranslations("StockWork.todo");
  const { open } = useDesk();
  const words = useWords();
  const go = useGo();
  const [removing, setRemoving] = useState<Lost | null>(null);
  return (
    <>
      <Group title={t("notFound")} items={pallets} keyOf={({ id }) => id}>
        {(pallet) => (
          <ListRow
            title={pallet.code}
            facts={words.line(
              words.product(pallet.productId),
              pallet.lastPlaceId !== undefined &&
                t("lastIn", { spot: words.place(pallet.lastPlaceId) }),
            )}
            onOpen={() => go.pallet(pallet.id)}
            actions={
              <>
                {rights.approve ? (
                  <IconButton
                    variant="ghost"
                    label={t("removeOne", { pallet: pallet.code })}
                    className="text-muted"
                    onClick={() => setRemoving(pallet)}
                  >
                    <Trash2 aria-hidden="true" />
                  </IconButton>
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
              </>
            }
          />
        )}
      </Group>
      <RemoveMissing pallet={removing} onClose={() => setRemoving(null)} />
    </>
  );
}
