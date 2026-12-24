"use client";

import type { ReactNode } from "react";
import { ListRow } from "@/components/ui/ListRow";
import { StatusBadge } from "@/components/ui/StatusBadge";
import type { BoardPallet } from "../../../../convex/model/stock/board";
import { useDesk, usePoint } from "../desk/DeskContext";
import { TickRow } from "./TickRow";
import { usePalletWords } from "./usePalletWords";

/**
 * One pallet in a list: its code, what is on it and what is special about it.
 * It is outlined on the map while somebody points at it. With `checked` it
 * can be ticked; opening it stays possible.
 */
export function PalletRow({
  pallet,
  product = false,
  place = false,
  checked,
  onCheckedChange,
  disabled = false,
  mark,
  footer,
}: {
  readonly pallet: BoardPallet;
  /** Names the product too, for lists with several. */
  readonly product?: boolean;
  /** Names the spot too. */
  readonly place?: boolean;
  readonly checked?: boolean;
  readonly onCheckedChange?: (checked: boolean) => void;
  readonly disabled?: boolean;
  /** In place of the usual mark. */
  readonly mark?: ReactNode;
  readonly footer?: ReactNode;
}) {
  const { board, open } = useDesk();
  const { markOf, factsOf, open: openLabel } = usePalletWords();
  const point = usePoint();
  const placed = board.stock.pallets.get(pallet.id);
  const own = markOf(pallet, placed);
  const status =
    mark ??
    (own ? <StatusBadge compact tone={own.tone} label={own.label} /> : null);
  const facts = factsOf(pallet, {
    product,
    ...(place && placed ? { place: placed.at.place.code } : {}),
  });
  const show = () => open({ at: "pallet", id: pallet.id });
  if (checked !== undefined && onCheckedChange)
    return (
      <TickRow
        title={pallet.code}
        facts={facts}
        status={status}
        checked={checked}
        onCheckedChange={onCheckedChange}
        disabled={disabled}
        onOpen={show}
        openLabel={openLabel(pallet.code)}
        onPoint={(on) => point(on ? pallet.id : null)}
        footer={footer}
      />
    );
  return (
    <ListRow
      title={pallet.code}
      facts={facts}
      status={status}
      onOpen={show}
      onPoint={(on) => point(on ? pallet.id : null)}
      footer={footer}
    />
  );
}
