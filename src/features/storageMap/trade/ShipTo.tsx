"use client";

import { useTranslations } from "next-intl";
import { useId } from "react";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { FormField } from "@/components/ui/FormField";
import { FormSelect } from "@/components/ui/FormSelect";
import { Input } from "@/components/ui/input";
import { Segmented } from "@/components/ui/Segmented";
import { CustomerPicker } from "@/features/customers";
import { NAVIGATION_PERMISSION } from "../../../../convex/model/authorization/navigationPermissions";
import { useDesk } from "../desk/DeskContext";
import type { Party } from "./shipDraft";

const KINDS = ["CUSTOMER", "BUILDING"] as const;
const MAX_NAME = 80;

/** Who gets the shipment: a customer, one of our own buildings, or nobody yet. */
export function ShipTo({
  value,
  onValueChange,
  error,
}: {
  readonly value: Party | null;
  readonly onValueChange: (to: Party | null) => void;
  readonly error?: string | undefined;
}) {
  const t = useTranslations("StockTrade.ship");
  const id = useId();
  const { building, buildings } = useDesk();
  const { navigationPermissions } = useWorkspace();
  const mayChoose = navigationPermissions.includes(
    NAVIGATION_PERMISSION.customers,
  );
  const others = buildings.filter((one) => one.id !== building.id);
  const customer = value?.kind === "CUSTOMER" ? value : null;
  // Somebody who may not read the customers types the name.
  const typed = customer !== null && !customer.customerId;
  const toBuilding = (buildingId: string) => {
    const other = others.find((one) => one.id === buildingId);
    if (other)
      onValueChange({
        kind: "BUILDING",
        buildingId: other.id,
        name: other.name,
      });
  };
  return (
    <div className="space-y-2">
      {others.length ? (
        <div className="space-y-1.5">
          <p className="text-xs leading-[1.125rem] font-medium">{t("to")}</p>
          <Segmented
            fill
            label={t("to")}
            value={value?.kind ?? "CUSTOMER"}
            options={KINDS.map((kind) => ({
              value: kind,
              label: t(`toKind.${kind}`),
            }))}
            onValueChange={(kind) =>
              kind === "BUILDING"
                ? toBuilding(others[0]!.id)
                : onValueChange(null)
            }
          />
        </div>
      ) : null}
      {value?.kind === "BUILDING" ? (
        <FormSelect
          label={t("building")}
          value={value.buildingId}
          options={others.map((one) => ({ value: one.id, label: one.name }))}
          onValueChange={toBuilding}
          placeholder={t("building")}
          emptyLabel={t("building")}
          error={error}
        />
      ) : (
        <>
          {mayChoose ? (
            <CustomerPicker
              label={t("customer")}
              value={customer?.customerId ?? ""}
              unlinkedLabel={t(typed ? "notListed" : "notDecided")}
              searchPlaceholder={t("findCustomer")}
              onChange={(customerId) => {
                if (customerId === (customer?.customerId ?? "")) return;
                onValueChange(
                  customerId
                    ? {
                        kind: "CUSTOMER",
                        customerId: customerId as NonNullable<
                          (Party & { kind: "CUSTOMER" })["customerId"]
                        >,
                        // The server puts in the name it has today.
                        name: "",
                      }
                    : null,
                );
              }}
            />
          ) : null}
          {!mayChoose || typed ? (
            <FormField
              id={id}
              label={t(mayChoose ? "name" : "customer")}
              error={error}
            >
              {(control) => (
                <Input
                  {...control}
                  value={customer?.name ?? ""}
                  maxLength={MAX_NAME}
                  autoComplete="off"
                  className="min-h-9 py-1"
                  onChange={(event) =>
                    // An empty name stays a name, or the field would go away.
                    onValueChange({
                      kind: "CUSTOMER",
                      name: event.target.value,
                    })
                  }
                />
              )}
            </FormField>
          ) : error ? (
            <p role="alert" className="text-xs leading-relaxed text-danger">
              {error}
            </p>
          ) : null}
        </>
      )}
    </div>
  );
}
