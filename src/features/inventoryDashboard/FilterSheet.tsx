"use client";

import { useTranslations } from "next-intl";
import {
  useDeferredValue,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { optionClasses } from "@/components/ui/optionClasses";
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
import {
  useAging,
  useCustomerChoices,
  type DashboardContext,
  type Ready,
} from "./dashboardApi";

export interface Option {
  readonly id: string;
  readonly label: string;
}

export function OptionButton({
  pressed,
  onClick,
  disabled,
  label,
  children,
}: {
  readonly pressed: boolean;
  readonly onClick: () => void;
  readonly disabled?: boolean;
  /** Names an icon-only option: 32 px to see, 48 px to tap (leave 16 px around it). */
  readonly label?: string;
  readonly children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "rounded-full border text-sm transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-40",
        label === undefined
          ? "min-h-9 px-3 py-1.5"
          : "relative grid size-8 place-items-center rounded-lg after:absolute after:-inset-2 [&_svg]:size-4",
        optionClasses(pressed),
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

/**
 * Customers with jobs not delivered yet, searched by name on the server. The
 * last answer stays on screen while the next search loads.
 */
function useCustomerOptions(warehouseId: string, search: string) {
  const deferred = useDeferredValue(search.trim());
  const state = useCustomerChoices(warehouseId, { search: deferred });
  const [last, setLast] = useState<{
    readonly search: string;
    readonly value: Ready<"customers">;
  } | null>(null);
  if (state.status === "ready" && last?.search !== deferred)
    setLast({ search: deferred, value: state.value });
  return {
    ready: state.status === "ready" ? state.value : (last?.value ?? null),
    unavailable: state.status === "denied" || state.status === "refused",
  };
}

/** The filter choices; the apply button counts the jobs in stock they leave. */
function FilterForm({
  ctx,
  applied,
  customers: appliedCustomers,
  buildings,
  onApply,
  completion,
}: {
  readonly ctx: DashboardContext;
  readonly applied: DashboardFilterState;
  /** Names of the applied customer filters. */
  readonly customers: readonly Option[];
  readonly buildings: readonly Option[];
  readonly onApply: (filters: DashboardFilterState) => void;
  readonly completion: React.RefObject<SheetCompletionHandle | null>;
}) {
  const t = useTranslations("InventoryDashboard.filters");
  const [draft, setDraft] = useState(applied);
  const [search, setSearch] = useState("");
  // Names of every customer shown so far, so a choice keeps its name when a
  // search hides it.
  const [names, setNames] = useState(
    () => new Map(appliedCustomers.map((option) => [option.id, option.label])),
  );
  const searchId = useId();
  const choices = useCustomerOptions(ctx.warehouseId, search);
  // The count is of jobs in stock. A job on pallets is due before any of it is
  // packed, so where there are such jobs the page can show more than that.
  const uncounted = ctx.hasPalletJobs;
  const result = useAging(ctx, { filters: draft, skip: uncounted });
  const listed: Option[] =
    choices.ready?.customers.map((row) => ({ id: row.id, label: row.name })) ??
    [];
  // Chosen customers the current list does not show stay visible first.
  const chosenElsewhere = draft.customerIds
    .filter((id) => !listed.some((option) => option.id === id))
    .map((id) => ({ id, label: names.get(id) ?? t("customerChip") }));
  const toggleCustomer = (option: Option) => {
    if (!names.has(option.id))
      setNames(new Map(names).set(option.id, option.label));
    setDraft({ ...draft, customerIds: toggle(draft.customerIds, option.id) });
  };
  const apply = uncounted
    ? t("applyUncounted")
    : result.status === "ready"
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
          <div className="flex flex-wrap gap-1.5">
            {[...chosenElsewhere, ...listed].map((option) => (
              <OptionButton
                key={option.id}
                pressed={draft.customerIds.includes(option.id)}
                onClick={() => toggleCustomer(option)}
              >
                {option.label}
              </OptionButton>
            ))}
          </div>
          {choices.ready === null ? (
            <p className="text-sm text-muted">
              {choices.unavailable
                ? t("customersUnavailable")
                : t("loadingCustomers")}
            </p>
          ) : listed.length === 0 ? (
            <p className="text-sm text-muted">{t("noCustomers")}</p>
          ) : null}
          <p className="text-xs text-muted">
            {choices.ready?.capped ? t("customersCapped") : t("customerHint")}
          </p>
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
  readonly customers: readonly Option[];
  readonly buildings: readonly Option[];
  readonly onApply: (filters: DashboardFilterState) => void;
}) {
  const t = useTranslations("InventoryDashboard.filters");
  const completion = useRef<SheetCompletionHandle | null>(null);
  const content = useRef<HTMLDivElement>(null);
  return (
    <Sheet open={open} onOpenChange={onOpenChange} completionRef={completion}>
      {trigger}
      <SheetContent
        ref={content}
        className="max-w-md gap-0 outline-none data-[side=right]:w-full"
        closeLabel={t("close")}
        aria-describedby={undefined}
        // The sheet itself takes focus, not the customer search: a phone's
        // keyboard would cover the choices and the apply button.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          content.current?.focus();
        }}
      >
        <SheetHeader className="shrink-0 border-b border-border pr-14">
          <SheetTitle>{t("title")}</SheetTitle>
        </SheetHeader>
        {open ? <FilterForm {...form} completion={completion} /> : null}
      </SheetContent>
    </Sheet>
  );
}
