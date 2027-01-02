"use client";

import { useQuery } from "@/lib/convex/react";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { api } from "../../../convex/_generated/api";
import { NAVIGATION_PERMISSION } from "../../../convex/model/authorization/navigationPermissions";
import { useCustomerNavigationAccess } from "@/components/providers/CustomerNavigationAccessProvider";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { CursorPagination } from "@/components/system/CursorPagination";
import { SelectControl } from "@/components/ui/SelectControl";
import { SearchField } from "@/components/ui/SearchField";
import { useCursorStack } from "@/hooks/useCursorStack";
import { useDebouncedSearch } from "@/hooks/useScanContinuation";

export interface CustomerPickerProps {
  readonly label: string;
  readonly value: string;
  readonly onChange: (customerId: string) => void;
  readonly unlinkedLabel: string;
  readonly searchPlaceholder?: string;
  readonly disabled?: boolean;
  /** Skip querying customer options while hidden (e.g. inside a collapsed disclosure). */
  readonly enabled?: boolean;
  readonly testId?: string;
}

/** The "no customer" choice, told apart from a blank the user did not choose. */
const UNLINKED = "UNLINKED";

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
  enabled = true,
  testId,
}: CustomerPickerProps) {
  const t = useTranslations("Customers");
  const { navigationPermissions } = useWorkspace();
  // Without a warehouse the grants of the organization say it.
  const { permissions } = useCustomerNavigationAccess();
  const canReadCustomers = [...navigationPermissions, ...permissions].includes(
    NAVIGATION_PERMISSION.customers,
  );
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebouncedSearch(search);
  const settledSearch = search === "" ? "" : debouncedSearch;
  const debouncing = search !== settledSearch;
  const pages = useCursorStack(settledSearch.trim());
  const outcome = useQuery(
    api.customers.linking.searchCustomerOptions,
    canReadCustomers && enabled
      ? {
          ...(settledSearch.trim() ? { search: settledSearch.trim() } : {}),
          ...(value ? { includeCustomerId: value } : {}),
          ...(pages.cursor === undefined ? {} : { scanCursor: pages.cursor }),
        }
      : "skip",
  );
  if (!canReadCustomers) return null;

  const loading = outcome === undefined || debouncing;
  const rows = outcome?.ok ? outcome.value.items : [];
  const paging = pages.controls(
    outcome?.ok && outcome.value.hasMore ? outcome.value.scanCursor : undefined,
    loading,
  );
  const emptyIntermediatePage =
    !loading && rows.length === 0 && (paging.canPrevious || paging.canNext);
  const options = [
    { value: UNLINKED, label: unlinkedLabel },
    ...rows.map((customer) => ({
      value: customer.customerId,
      label: `${customer.name} (${customer.code})`,
    })),
  ];

  return (
    <div className="space-y-1.5">
      <span className="block text-sm font-medium text-text">{label}</span>
      {searchPlaceholder ? (
        <SearchField
          label={searchPlaceholder}
          clearLabel={t("clearSearch")}
          value={search}
          onValueChange={(nextValue) => {
            setSearch(nextValue);
          }}
          disabled={disabled}
          data-testid={testId ? `${testId}-search` : undefined}
        />
      ) : null}
      <SelectControl
        label={label}
        value={value || UNLINKED}
        onValueChange={(next) => {
          // Blank is not a choice: the select reports it on its own while the
          // options don't hold a value that was set from outside.
          if (next) onChange(next === UNLINKED ? "" : next);
        }}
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
