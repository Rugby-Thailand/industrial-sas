"use client";

import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { ListRow } from "@/components/ui/ListRow";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { useDesk } from "../../desk/DeskContext";
import { canFill } from "../../parts/canLeave";
import { Group } from "../../parts/Group";
import { useWords } from "../../parts/useWords";
import type { Rights } from "../../parts/useRights";
import { useSay } from "../useSay";
import type { Steps } from "../useSteps";
import type { WaitingItem } from "../useWaiting";

type Shipment = WaitingItem<"shipments">;

/** Planned shipments, the first to leave first. */
export function Shipments({
  items,
  rights,
  steps,
}: {
  readonly items: readonly Shipment[];
  readonly rights: Rights;
  readonly steps: Steps;
}) {
  const t = useTranslations("StockWork.todo");
  const { open, board, today } = useDesk();
  const words = useWords();
  const say = useSay();
  const shortOf = ({ short }: Shipment) =>
    say.names(
      short.map(({ product, unit, quantity }) =>
        t(unit === "PALLETS" ? "shortPallets" : "shortPieces", {
          count: quantity,
          product: product.name,
          unit: product.unit,
        }),
      ),
    );
  return (
    <Group
      title={t("shipments")}
      items={items}
      keyOf={({ id }) => id}
      first={5}
    >
      {(shipment) => {
        const { id, number, to, leavesOn, late, loaded, waiting } = shipment;
        const load = () => open({ at: "load", id });
        const change = () => open({ at: "ship", id });
        return (
          <ListRow
            title={to?.name ?? t("shipment", { number })}
            facts={words.line(
              words.pallets(shipment.pallets),
              waiting > 0 && t("inWaitingArea", { count: waiting }),
              loaded > 0 && t("loaded", { count: loaded }),
              shipment.reference ?? number,
            )}
            status={
              late ? (
                <StatusBadge
                  compact
                  tone="warning"
                  label={t("late", { days: -words.daysTo(leavesOn) })}
                />
              ) : (
                <span className="text-xs text-muted">
                  {words.day(leavesOn)}
                </span>
              )
            }
            onOpen={() => open({ at: "shipment", id })}
            footer={
              <div className="space-y-1.5">
                {shipment.short.length ? (
                  <p className="text-xs text-warning">
                    {t("short", { list: shortOf(shipment) })}
                  </p>
                ) : null}
                <div className="flex flex-wrap justify-end gap-2 empty:hidden">
                  {rights.plan &&
                  canFill(board.stock.places, shipment, today) ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={steps.busy}
                      onClick={() => steps.fill({ id, number })}
                    >
                      {t("fill")}
                    </Button>
                  ) : rights.plan ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={change}
                    >
                      {t("change")}
                    </Button>
                  ) : null}
                  {rights.goods && shipment.pallets > 0 ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={load}
                    >
                      {loaded ? t("continueLoading") : t("load")}
                    </Button>
                  ) : null}
                </div>
              </div>
            }
          />
        );
      }}
    </Group>
  );
}
