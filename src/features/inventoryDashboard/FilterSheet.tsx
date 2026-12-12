"use client";

import { useTranslations } from "next-intl";
import { useId, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetHeader,
  SheetTitle,
  type SheetCompletionHandle,
} from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import {
  MAX_FILTER_VALUES,
  NO_FILTERS,
  STORAGE_FORMATS,
  type DashboardFilterState,
} from "./dashboardState";
import { useAging, useByCustomer, type DashboardContext } from "./dashboardApi";

export interface Option {
  readonly id: string;
  readonly label: string;
}

export function OptionButton({
  pressed,
  onClick,
  disabled,
  children,
}: {
  readonly pressed: boolean;
  readonly onClick: () => void;
  readonly disabled?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "min-h-9 rounded-full border px-3 py-1.5 text-sm transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-40",
        pressed
          ? "border-accent bg-accent text-accent-contrast"
          : "border-border bg-surface text-text hover:bg-raised",
      )}
    >
      {children}
    </button>
  );
}

function Group({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="space-y-2">
      <h3
        id={id}
        className="text-xs font-bold tracking-wide text-muted uppercase"
      >
        {title}
      </h3>
      {children}
    </section>
  );
}

const toggle = <T,>(list: readonly T[], value: T) =>
  list.includes(value)
    ? list.filter((item) => item !== value)
    : [...list, value].slice(0, MAX_FILTER_VALUES);

/** The filter choices; the apply button counts the jobs in stock they leave. */
function FilterForm({
  ctx,
  applied,
  buildings,
  onApply,
  completion,
}: {
  readonly ctx: DashboardContext;
  readonly applied: DashboardFilterState;
  readonly buildings: readonly Option[];
  readonly onApply: (filters: DashboardFilterState) => void;
  readonly completion: React.RefObject<SheetCompletionHandle | null>;
}) {
  const t = useTranslations("InventoryDashboard.filters");
  const [draft, setDraft] = useState(applied);
  const [search, setSearch] = useState("");
  const searchId = useId();
  const customers = useByCustomer(ctx, NO_FILTERS);
  const result = useAging(ctx, draft);
  const customerOptions: Option[] =
    customers.status === "ready"
      ? customers.value.customers.flatMap((row) =>
          row.customerId && row.name
            ? [{ id: row.customerId, label: row.name }]
            : [],
        )
      : [];
  const query = search.trim().toLocaleLowerCase();
  const shown = customerOptions.filter((option) =>
    option.label.toLocaleLowerCase().includes(query),
  );
  const apply =
    result.status === "ready"
      ? t("apply", { count: result.value.total })
      : result.status === "loading"
        ? t("applyCounting")
        : t("applyUncounted");
  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        completion.current?.complete(() => onApply(draft));
      }}
    >
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4">
        <Group title={t("customer")}>
          <label htmlFor={searchId} className="sr-only">
            {t("searchCustomer")}
          </label>
          <Input
            id={searchId}
            value={search}
            placeholder={t("searchCustomer")}
            onChange={(event) => setSearch(event.target.value)}
          />
          {customers.status === "loading" ? (
            <p className="text-sm text-muted">{t("loadingCustomers")}</p>
          ) : customers.status !== "ready" ? (
            <p className="text-sm text-muted">{t("customersUnavailable")}</p>
          ) : shown.length === 0 ? (
            <p className="text-sm text-muted">{t("noCustomers")}</p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {shown.map((option) => (
                <OptionButton
                  key={option.id}
                  pressed={draft.customerIds.includes(option.id)}
                  onClick={() =>
                    setDraft({
                      ...draft,
                      customerIds: toggle(draft.customerIds, option.id),
                    })
                  }
                >
                  {option.label}
                </OptionButton>
              ))}
            </div>
          )}
          <p className="text-xs text-muted">{t("customerHint")}</p>
        </Group>
        {buildings.length ? (
          <Group title={t("building")}>
            <div className="flex flex-wrap gap-1.5">
              {buildings.map((option) => (
                <OptionButton
                  key={option.id}
                  pressed={draft.buildingIds.includes(option.id)}
                  onClick={() =>
                    setDraft({
                      ...draft,
                      buildingIds: toggle(draft.buildingIds, option.id),
                    })
                  }
                >
                  {option.label}
                </OptionButton>
              ))}
            </div>
          </Group>
        ) : null}
        <Group title={t("storageType")}>
          <div className="flex flex-wrap gap-1.5">
            {STORAGE_FORMATS.map((format) => (
              <OptionButton
                key={format}
                pressed={draft.storageFormats.includes(format)}
                onClick={() =>
                  setDraft({
                    ...draft,
                    storageFormats: toggle(draft.storageFormats, format),
                  })
                }
              >
                {t(`formats.${format}`)}
              </OptionButton>
            ))}
          </div>
        </Group>
        <Group title={t("show")}>
          <OptionButton
            pressed={draft.lateOnly}
            onClick={() => setDraft({ ...draft, lateOnly: !draft.lateOnly })}
          >
            {t("lateOnly")}
          </OptionButton>
        </Group>
      </div>
      <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-border p-4">
        <Button
          type="button"
          variant="ghost"
          className="mr-auto"
          onClick={() => setDraft(NO_FILTERS)}
        >
          {t("clearAll")}
        </Button>
        <SheetClose asChild>
          <Button type="button" variant="outline">
            {t("cancel")}
          </Button>
        </SheetClose>
        <Button type="submit">{apply}</Button>
      </div>
    </form>
  );
}

export function FilterSheet({
  open,
  onOpenChange,
  trigger,
  ...form
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly trigger: ReactNode;
  readonly ctx: DashboardContext;
  readonly applied: DashboardFilterState;
  readonly buildings: readonly Option[];
  readonly onApply: (filters: DashboardFilterState) => void;
}) {
  const t = useTranslations("InventoryDashboard.filters");
  const completion = useRef<SheetCompletionHandle | null>(null);
  return (
    <Sheet open={open} onOpenChange={onOpenChange} completionRef={completion}>
      {trigger}
      <SheetContent
        className="max-w-md gap-0 data-[side=right]:w-full"
        closeLabel={t("close")}
        aria-describedby={undefined}
      >
        <SheetHeader className="shrink-0 border-b border-border pr-14">
          <SheetTitle>{t("title")}</SheetTitle>
        </SheetHeader>
        {open ? <FilterForm {...form} completion={completion} /> : null}
      </SheetContent>
    </Sheet>
  );
}
