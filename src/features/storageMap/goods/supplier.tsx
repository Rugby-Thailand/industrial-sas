"use client";

import { useMemo } from "react";
import { useTranslations } from "next-intl";
import { useEffectiveGrants } from "@/components/providers/EffectiveGrantsContext";
import { useCan } from "@/hooks/useCan";
import { useDebouncedSearch } from "@/hooks/useScanContinuation";
import { useQuery } from "@/lib/convex/react";
import { TextLine } from "@/features/storageKit";
import { api } from "../../../../convex/_generated/api";
import { PROCUREMENT_ENTRY_PERMISSION_CODES } from "../../../../convex/model/authorization/navigationPermissions";
import { useDesk } from "../desk/DeskContext";

export interface Supplier {
  readonly name: string;
  /** The supplier in Purchasing, when it is one. */
  readonly id?: string | undefined;
}
export const supplierFrom = (record: {
  readonly supplierName: string | null;
  readonly supplierId: string | null;
}): Supplier => ({
  name: record.supplierName ?? "",
  id: record.supplierId ?? undefined,
});
export const sameSupplier = (a: Supplier, b: Supplier) =>
  a.name.trim() === b.name.trim() && a.id === b.id;

/** Purchasing keeps its suppliers by currency; the stock counts in baht. */
const CURRENCY = "THB";
const OFFERED = 20;

/**
 * Who goods come from. It is typed, and the names of Purchasing and of the
 * products here are offered. A name of Purchasing links its supplier.
 */
export function useSupplier(value: Supplier, was?: Supplier) {
  const { board } = useDesk();
  const grants = useEffectiveGrants();
  const mayRead = useCan("purchaseSourcing", "update");
  const mayLink = PROCUREMENT_ENTRY_PERMISSION_CODES.some((code) =>
    grants?.grantedCodes.includes(code),
  );
  const name = value.name.trim();
  const typed = useDebouncedSearch(name);
  // Without the module it answers with a refusal: then the name is only typed.
  const answer = useQuery(
    api.procurement.orders.listEligibleSuppliers,
    mayRead
      ? { currency: CURRENCY, namePrefix: typed, limit: OFFERED }
      : "skip",
  );
  const linked = useMemo(
    () => (answer?.ok ? answer.value.items : []),
    [answer],
  );
  const names = useMemo(
    () =>
      [
        ...new Set([
          ...linked.map((supplier) => supplier.name),
          ...[...board.products.values()].flatMap(
            ({ supplier }) => supplier ?? [],
          ),
        ]),
      ].sort((a, b) => a.localeCompare(b)),
    [linked, board.products],
  );
  const id =
    value.id ??
    linked.find(
      (supplier) => supplier.name.toLowerCase() === name.toLowerCase(),
    )?.supplierId;
  // Only somebody with Purchasing may link one; what is linked stays so.
  const mayKeep = mayLink || id === was?.id;
  return {
    names,
    linked: id !== undefined,
    /** What a change takes. */
    args: {
      supplierName: name,
      ...(id !== undefined && mayKeep ? { supplierId: id } : {}),
    },
  };
}

export function SupplierField({
  label,
  value,
  onValueChange,
  known,
  hint,
  error,
}: {
  readonly label: string;
  readonly value: Supplier;
  readonly onValueChange: (supplier: Supplier) => void;
  readonly known: ReturnType<typeof useSupplier>;
  readonly hint?: string | undefined;
  readonly error?: string | undefined;
}) {
  const t = useTranslations("StockGoods.supplier");
  return (
    <TextLine
      label={label}
      value={value.name}
      onValueChange={(name) => onValueChange({ name })}
      suggestions={known.names}
      hint={known.linked ? t("linked") : hint}
      error={error}
    />
  );
}
