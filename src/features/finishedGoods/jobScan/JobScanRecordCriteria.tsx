"use client";

import { UserRound, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState, type ReactNode } from "react";
import { CustomerPicker } from "@/features/customers";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/IconButton";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Segmented } from "@/components/ui/Segmented";
import { useBusinessDateText } from "@/hooks/useBusinessClock";
import { useCan } from "@/hooks/useCan";
import { fgRefs } from "@/lib/convex/finishedGoodsApi";
import { useConvex, useQuery } from "@/lib/convex/react";
import { api } from "../../../../convex/_generated/api";
import { JobScanRecordSearch } from "./JobScanRecordSearch";
import type { JobScanRecordState } from "./useJobScanRecordState";

/** Status, search and the customer or due-date filter over the records. */
export function JobScanRecordCriteria({
  warehouseId,
  criteria,
  canUpdate,
  disabled,
  searchDisabled,
  onChange,
}: {
  readonly warehouseId: string;
  readonly criteria: JobScanRecordState;
  readonly canUpdate: boolean;
  readonly disabled: boolean;
  readonly searchDisabled: boolean;
  readonly onChange: (next: Partial<JobScanRecordState>) => void;
}) {
  const t = useTranslations("JobScan");
  const convex = useConvex();
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Segmented
          label={t("recordList.status")}
          fill
          className="sm:w-fit sm:shrink-0"
          value={criteria.filter}
          disabled={disabled}
          onValueChange={(filter) => onChange({ filter })}
          options={[
            { value: "UNMAPPED", label: t("unmapped") },
            { value: "MAPPED", label: t("mapped") },
            { value: "ALL", label: t("all") },
            { value: "SHIPPED", label: t("shipped") },
          ]}
        />
        <LinkedFilters
          criteria={criteria}
          disabled={disabled}
          onChange={onChange}
        />
      </div>
      <JobScanRecordSearch
        warehouseId={warehouseId}
        criteria={criteria}
        canManage={canUpdate}
        disabled={searchDisabled}
        onChange={onChange}
        interpret={async (prompt) => {
          const outcome = await convex.action(fgRefs.interpretJobScanSearch, {
            warehouseId,
            prompt,
          });
          return outcome.ok && outcome.value.ok ? outcome.value.value : null;
        }}
        readTicketPhoto={async (imageDataUrl) => {
          const outcome = await convex.action(fgRefs.readJobTicketForSearch, {
            warehouseId,
            imageDataUrl,
          });
          return outcome.ok
            ? outcome.value
            : { ok: false, error: { code: "AI_DENIED" } };
        }}
      />
    </div>
  );
}

/** One customer's jobs, and what is due by a day. Each shows while it is on. */
function LinkedFilters({
  criteria: { customerId, dueBy },
  disabled,
  onChange,
}: {
  readonly criteria: JobScanRecordState;
  readonly disabled: boolean;
  readonly onChange: (next: Partial<JobScanRecordState>) => void;
}) {
  const t = useTranslations("JobScan.linkedFilter");
  const date = useBusinessDateText();
  const canReadCustomers = useCan("customers", "read");
  const [choosing, setChoosing] = useState(false);
  const customer = useQuery(
    api.customers.catalogue.getCustomer,
    canReadCustomers && customerId ? { customerId } : "skip",
  );
  const name = customer?.ok
    ? (customer.value?.name ?? t("customerGone"))
    : t("customer");
  return (
    <>
      {canReadCustomers && !customerId ? (
        <Popover open={choosing} onOpenChange={setChoosing}>
          <PopoverTrigger asChild>
            <Button type="button" variant="outline" disabled={disabled}>
              <UserRound aria-hidden="true" />
              {t("customer")}
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-80 p-3">
            <CustomerPicker
              label={t("customer")}
              value=""
              onChange={(value) => {
                if (!value) return;
                setChoosing(false);
                onChange({ customerId: value });
              }}
              unlinkedLabel={t("anyCustomer")}
              searchPlaceholder={t("searchCustomer")}
              testId="job-scan-customer-filter"
            />
          </PopoverContent>
        </Popover>
      ) : null}
      {customerId ? (
        <FilterChip
          removeLabel={t("removeCustomer")}
          disabled={disabled}
          onRemove={() => onChange({ customerId: undefined })}
        >
          {name}
        </FilterChip>
      ) : null}
      {dueBy ? (
        <FilterChip
          removeLabel={t("removeDue")}
          disabled={disabled}
          onRemove={() => onChange({ dueBy: undefined })}
        >
          {t("dueBy", { date: date(dueBy) })}
        </FilterChip>
      ) : null}
    </>
  );
}

function FilterChip({
  children,
  removeLabel,
  disabled,
  onRemove,
}: {
  readonly children: ReactNode;
  readonly removeLabel: string;
  readonly disabled: boolean;
  readonly onRemove: () => void;
}) {
  return (
    <span className="inline-flex max-w-full items-center rounded-md border border-border bg-accent-surface pl-3 text-sm">
      <span className="min-w-0 wrap-anywhere">{children}</span>
      <IconButton
        variant="ghost"
        label={removeLabel}
        disabled={disabled}
        onClick={onRemove}
      >
        <X aria-hidden="true" />
      </IconButton>
    </span>
  );
}
