"use client";

import { useQuery } from "@/lib/convex/react";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { api } from "../../../convex/_generated/api";
import { NAVIGATION_PERMISSION } from "../../../convex/model/authorization/navigationPermissions";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { CursorPagination } from "@/components/system/CursorPagination";
import { Input } from "@/components/ui/input";
import { SelectControl } from "@/components/ui/SelectControl";
import { useCursorStack } from "@/hooks/useCursorStack";

export interface CustomerPickerProps {
  readonly label: string;
  readonly value: string;
  readonly onChange: (customerId: string) => void;
  readonly unlinkedLabel: string;
  readonly searchPlaceholder?: string;
  readonly disabled?: boolean;
  readonly testId?: string;
}

/**
 * Optional searchable active-customer selector for products and job-scan
 * corrections. Only queries customer options when the signed-in member holds
 * `masterData.customer.read`, so warehouse-only staff never trigger denials.
 */
export function CustomerPicker({
  label,
  value,
  onChange,
  unlinkedLabel,
  searchPlaceholder,
  disabled = false,
  testId,
}: CustomerPickerProps) {
  const t = useTranslations("Customers");
  const { navigationPermissions } = useWorkspace();
  const canReadCustomers = navigationPermissions.includes(
    NAVIGATION_PERMISSION.customers,
  );
  const [search, setSearch] = useState("");
  const pages = useCursorStack();
  const outcome = useQuery(
    api.customers.linking.searchCustomerOptions,
    canReadCustomers
      ? {
          ...(search.trim() ? { search: search.trim() } : {}),
          ...(value ? { includeCustomerId: value } : {}),
          ...(pages.cursor === undefined ? {} : { scanCursor: pages.cursor }),
        }
      : "skip",
  );
  if (!canReadCustomers) return null;

  const loading = outcome === undefined;
  const rows = outcome?.ok ? outcome.value.items : [];
  const paging = pages.controls(
    outcome?.ok && outcome.value.hasMore ? outcome.value.scanCursor : undefined,
    loading,
  );
  const emptyIntermediatePage =
    !loading && rows.length === 0 && (paging.canPrevious || paging.canNext);
  const options = [
    { value: "", label: unlinkedLabel },
    ...rows.map((customer) => ({
      value: customer.customerId,
      label: `${customer.name} (${customer.code})`,
    })),
  ];

  return (
    <div className="space-y-1.5">
      <span className="block text-sm font-medium text-text">{label}</span>
      {searchPlaceholder ? (
        <Input
          type="search"
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
            pages.reset();
          }}
          placeholder={searchPlaceholder}
          aria-label={searchPlaceholder}
          disabled={disabled}
          data-testid={testId ? `${testId}-search` : undefined}
        />
      ) : null}
      <SelectControl
        label={label}
        value={value}
        onValueChange={onChange}
        options={options}
        placeholder={unlinkedLabel}
        emptyLabel={unlinkedLabel}
        disabled={disabled}
        pending={loading}
        {...(testId === undefined ? {} : { testId })}
      />
      {emptyIntermediatePage ? (
        <p
          className="text-xs text-muted"
          data-testid={testId ? `${testId}-empty-page` : undefined}
        >
          {t("pickerEmptyPage")}
        </p>
      ) : null}
      <CursorPagination
        {...paging}
        label={label}
        disabled={disabled}
        testIdPrefix={testId}
      />
    </div>
  );
}
