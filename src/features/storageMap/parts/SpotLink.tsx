"use client";

import type { ReactNode } from "react";
import { useDesk } from "../desk/DeskContext";
import { useGo } from "./useGo";

/** The code of a spot in a sentence or a row. It opens the spot. */
export function SpotLink({
  code,
  id = "",
}: {
  readonly code: string;
  readonly id?: string | undefined;
}) {
  const { board } = useDesk();
  const go = useGo();
  const known = board.stock.byId.has(id)
    ? id
    : board.stock.byCode.get(code)?.place.id;
  // A spot of another building has no page here.
  return known === undefined ? (
    code
  ) : (
    <TextLink onClick={() => go.spot(known)}>{code}</TextLink>
  );
}

export function TextLink({
  onClick,
  disabled = false,
  children,
}: {
  readonly onClick: () => void;
  readonly disabled?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="relative rounded-sm font-semibold text-link underline-offset-2 after:absolute after:-inset-x-1 after:-inset-y-2 after:content-[''] hover:underline focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50 dense:after:hidden"
    >
      {children}
    </button>
  );
}
