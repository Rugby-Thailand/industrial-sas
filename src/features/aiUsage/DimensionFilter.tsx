"use client";

import { useQuery } from "convex/react";
import { useTranslations } from "next-intl";
import { Check } from "lucide-react";
import { useId, useState, type KeyboardEvent } from "react";

import { api } from "../../../convex/_generated/api";
import { useAiUsageAccess } from "@/components/providers/AiUsageAccessProvider";
import { Button } from "@/components/ui/button";
import { fieldControlClassName } from "@/components/ui/input";
import { useCatalogueSync } from "@/hooks/useCatalogueSync";
import { useDebouncedSearch } from "@/hooks/useScanContinuation";
import { useScanRecovery } from "@/hooks/useScanRecovery";
import { clientRef } from "@/lib/convex/clientRef";

export const actorOptionsRef = clientRef(api.aiUsage.dimensions.actorOptions);
export const warehouseOptionsRef = clientRef(
  api.aiUsage.dimensions.warehouseOptions,
);
export const labelsRef = clientRef(api.aiUsage.dimensions.labels);
/** Matches the server's per-request label bound. */
const MAX_LABEL_IDS = 100;

type Labelled = {
  readonly id: string;
  readonly name: string;
  readonly code?: string;
};

/**
 * Names for IDs that one displayed page needs and the report did not label.
 * Requests stay within one page; `null` while loading.
 */
export function useDimensionLabels(
  actorIds: readonly string[],
  warehouseIds: readonly string[],
) {
  const { clerkScope } = useAiUsageAccess();
  const actors = [...new Set(actorIds)].slice(0, MAX_LABEL_IDS).sort();
  const warehouses = [...new Set(warehouseIds)].slice(0, MAX_LABEL_IDS).sort();
  const outcome = useQuery(
    labelsRef,
    actors.length || warehouses.length
      ? {
          actorIds: actors,
          warehouseIds: warehouses,
          ...(clerkScope ? { expectedClerkScope: clerkScope } : {}),
        }
      : "skip",
  );
  const value =
    outcome?.ok && !("error" in outcome.value) ? outcome.value : null;
  return {
    loading: (actors.length > 0 || warehouses.length > 0) && !value,
    user: (id: string) => value?.users.find((u) => u.id === id)?.name,
    warehouse: (id: string) => value?.warehouses.find((w) => w.id === id)?.name,
  };
}

const hasRows = (value: object) =>
  "items" in value && Array.isArray(value.items) && value.items.length > 0;

/** Result pages one search may accumulate before asking for a narrower search. */
export const MAX_OPTION_PAGES = 5;

/**
 * One user or warehouse filter as a single async combobox: typing narrows the
 * server-paged list, More results appends the next bounded page, and the
 * selected value keeps its name when a later search or page excludes it.
 * Arrow keys, Home/End and Enter choose; Escape clears a typed search.
 */
export function DimensionFilter({
  kind,
  title,
  value,
  knownLabel,
  hideHeading = false,
  onChange,
}: {
  readonly kind: "actor" | "warehouse";
  readonly title: string;
  readonly value: string;
  /** A name the report or earlier choice already supplied for the selected value. */
  readonly knownLabel?: string | undefined;
  readonly hideHeading?: boolean;
  readonly onChange: (value: string, label?: string) => void;
}) {
  const t = useTranslations("AiUsage");
  const { clerkScope } = useAiUsageAccess();
  const baseId = useId();
  const [search, setSearch] = useState("");
  const [chosenLabels, setChosenLabels] = useState<
    Readonly<Record<string, string>>
  >({});
  const typed = search.trim();
  const settled = useDebouncedSearch(typed);
  // Each loaded page keeps its items so More results appends rather than
  // replaces; only the last page stays subscribed.
  const [stack, setStack] = useState<{
    key: string;
    cursors: (string | null)[];
    earlier: (readonly Labelled[])[];
  }>({ key: settled, cursors: [null], earlier: [] });
  const fresh = { key: settled, cursors: [null], earlier: [] };
  const current = stack.key === settled ? stack : fresh;
  if (stack.key !== settled) setStack(fresh);
  const { cursors, earlier } = current;
  const cursor = cursors.at(-1) ?? null;
  const paging = {
    cursor,
    canPrevious: cursors.length > 1,
    reset: () => setStack({ key: settled, cursors: [null], earlier: [] }),
    // An empty trailing page is dropped; its predecessor is read again.
    previous: () =>
      setStack({
        key: settled,
        cursors: cursors.slice(0, -1),
        earlier: earlier.slice(0, -1),
      }),
  };
  const requestKey = JSON.stringify([kind, settled, cursor]);
  const recovery = useScanRecovery(requestKey);
  const args =
    typed === settled
      ? {
          ...(settled ? { search: settled } : {}),
          cursor,
          ...(recovery.cursor ? { scanCursor: recovery.cursor } : {}),
          ...(recovery.attempt ? { attempt: recovery.attempt } : {}),
          ...(clerkScope ? { expectedClerkScope: clerkScope } : {}),
        }
      : ("skip" as const);
  const actorOutcome = useQuery(
    actorOptionsRef,
    kind === "actor" ? args : "skip",
  );
  const warehouseOutcome = useQuery(
    warehouseOptionsRef,
    kind === "warehouse" ? args : "skip",
  );
  // A skipped (still debouncing) search has no answer: an older search's
  // results never stand in for the newer text.
  const outcome =
    args === "skip"
      ? undefined
      : kind === "actor"
        ? actorOutcome
        : warehouseOutcome;
  const tracked = recovery.track(
    outcome === undefined
      ? undefined
      : outcome.ok && outcome.value
        ? { ok: true, value: outcome.value }
        : { ok: false },
  );
  useCatalogueSync({
    outcome: tracked.outcome,
    continuation: tracked.continuation,
    paging,
    resetKey: recovery.key,
    hasRows,
  });
  const page = outcome?.ok ? outcome.value : null;
  const ready = page?.status === "ready" ? page : null;
  // While newer text debounces, no page answers it: earlier pages of the
  // previous search are withdrawn at once, leaving All and the selection.
  const answering = args !== "skip";
  const items: readonly Labelled[] = [
    ...new Map(
      [
        ...(answering ? earlier.flat() : []),
        ...(answering ? (ready?.items ?? []) : []),
      ].map((option) => [option.id, option]),
    ).values(),
  ];
  const label = (option: Labelled) =>
    option.code ? `${option.name} · ${option.code}` : option.name;
  const selectedListed = items.some((option) => option.id === value);
  const cachedLabel = value ? (chosenLabels[value] ?? knownLabel) : undefined;
  const resolved = useDimensionLabels(
    kind === "actor" && value && !cachedLabel && !selectedListed ? [value] : [],
    kind === "warehouse" && value && !cachedLabel && !selectedListed
      ? [value]
      : [],
  );
  const listedLabel = items.find((option) => option.id === value);
  const selectedName = !value
    ? t("all")
    : (cachedLabel ??
      (listedLabel ? label(listedLabel) : undefined) ??
      (kind === "actor" ? resolved.user(value) : resolved.warehouse(value)) ??
      (resolved.loading
        ? "…"
        : t(kind === "actor" ? "unknownUser" : "unknownWarehouse")));
  const failed =
    (outcome && (!outcome.ok || !outcome.value)) ||
    page?.status === "reset" ||
    tracked.stalled;
  // A same-page retry needs new arguments, hence a fresh subscription.
  const retry = () => {
    paging.reset();
    recovery.retry();
  };
  const pending = !ready && !failed && !tracked.paused;
  const canMore = Boolean(ready && !ready.isDone);
  const atLimit = canMore && cursors.length >= MAX_OPTION_PAGES;
  const more = () => {
    if (!ready || ready.isDone || atLimit) return;
    setStack({
      key: settled,
      cursors: [...cursors, ready.continueCursor],
      earlier: [...earlier, ready.items],
    });
  };
  const options: readonly { id: string; text: string }[] = [
    { id: "", text: t("all") },
    ...(value && !selectedListed ? [{ id: value, text: selectedName }] : []),
    ...items.map((option) => ({ id: option.id, text: label(option) })),
  ];
  const [active, setActive] = useState(0);
  const activeIndex = Math.min(active, options.length - 1);
  const optionId = (index: number) => `${baseId}-option-${index}`;
  const listId = `${baseId}-list`;
  const labelId = `${baseId}-label`;
  const selectedId = `${baseId}-selected`;
  const select = (nextId: string, nextLabel?: string) => {
    if (nextId && nextLabel)
      setChosenLabels((labels) =>
        labels[nextId] === nextLabel
          ? labels
          : { ...labels, [nextId]: nextLabel },
      );
    onChange(nextId, nextId ? nextLabel : undefined);
  };
  const choose = (index: number) => {
    const option = options[index];
    if (!option) return;
    setActive(index);
    select(option.id, option.text);
  };
  const scrollTo = (index: number) => {
    setActive(index);
    document
      .getElementById(optionId(index))
      ?.scrollIntoView?.({ block: "nearest" });
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // Keys confirming an input method composition (Thai, CJK) are not choices.
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    const last = options.length - 1;
    if (event.key === "ArrowDown") scrollTo(Math.min(activeIndex + 1, last));
    else if (event.key === "ArrowUp") scrollTo(Math.max(activeIndex - 1, 0));
    else if (event.key === "Home" && !search) scrollTo(0);
    else if (event.key === "End" && !search) scrollTo(last);
    else if (event.key === "Enter") choose(activeIndex);
    else if (event.key === "Escape" && search) {
      // The filter sheet ignores this Escape (see data-escape-clears).
      setSearch("");
      setActive(0);
    } else return;
    event.preventDefault();
  };
  return (
    <div
      role="group"
      aria-labelledby={labelId}
      className="group/combo min-w-0 space-y-2"
    >
      <label
        id={labelId}
        htmlFor={`${baseId}-input`}
        className={hideHeading ? "sr-only" : "text-sm font-semibold text-text"}
      >
        {title}
      </label>
      <p id={selectedId} className="text-sm text-muted">
        {t("selectedValue", { value: selectedName })}
      </p>
      <input
        id={`${baseId}-input`}
        type="text"
        role="combobox"
        autoComplete="off"
        aria-autocomplete="list"
        aria-expanded="true"
        aria-controls={listId}
        aria-describedby={selectedId}
        aria-activedescendant={optionId(activeIndex)}
        data-escape-clears={search ? "true" : undefined}
        placeholder={t(kind === "actor" ? "searchUsers" : "searchWarehouses")}
        value={search}
        onChange={(event) => {
          setSearch(event.target.value);
          setActive(0);
        }}
        onKeyDown={onKeyDown}
        className={fieldControlClassName}
      />
      <div className="max-h-60 overflow-y-auto rounded-md border border-border bg-surface">
        <ul
          id={listId}
          role="listbox"
          aria-labelledby={labelId}
          aria-busy={pending || undefined}
          className="divide-y divide-border"
        >
          {options.map((option, index) => {
            const selected = option.id === value;
            return (
              <li
                key={option.id || "all"}
                id={optionId(index)}
                role="option"
                aria-selected={selected}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => choose(index)}
                className={`flex min-h-touch cursor-pointer items-center gap-2.5 px-3 py-2 text-sm text-text hover:bg-raised ${
                  index === activeIndex
                    ? "group-has-[input:focus]/combo:ring-2 group-has-[input:focus]/combo:ring-ring group-has-[input:focus]/combo:ring-inset"
                    : ""
                } ${selected ? "bg-accent-surface font-medium" : ""}`}
              >
                <Check
                  aria-hidden="true"
                  className={`size-4 shrink-0 ${selected ? "text-primary" : "invisible"}`}
                />
                <span className="min-w-0 break-words">{option.text}</span>
              </li>
            );
          })}
        </ul>
        <div aria-live="polite" className="text-sm">
          {pending ? (
            <p role="status" className="px-3 py-2 text-muted">
              {t("optionsLoading")}
            </p>
          ) : ready && !items.length && typed ? (
            <p role="status" className="px-3 py-2 text-muted">
              {t("optionsNoMatch")}
            </p>
          ) : null}
          {failed ? (
            <div role="alert" className="space-y-2 px-3 py-2 text-danger">
              <p>{t("optionsFailed")}</p>
              <Button type="button" variant="outline" size="sm" onClick={retry}>
                {t("optionsRetry")}
              </Button>
            </div>
          ) : tracked.paused ? (
            <div className="px-3 py-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={recovery.resume}
              >
                {t("optionsContinue")}
              </Button>
            </div>
          ) : atLimit ? (
            <p className="px-3 py-2 text-muted">
              {t("optionsRefine", { count: items.length })}
            </p>
          ) : canMore ? (
            <div className="px-3 py-2">
              <Button type="button" variant="ghost" size="sm" onClick={more}>
                {t("optionsMore")}
              </Button>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
