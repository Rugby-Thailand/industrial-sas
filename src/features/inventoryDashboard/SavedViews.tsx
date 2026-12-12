"use client";

import { useQuery } from "convex/react";
import { Bookmark, Plus, Users } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { CheckboxField } from "@/components/ui/CheckboxControl";
import { Input } from "@/components/ui/input";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
  type SheetCompletionHandle,
} from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import type { RefValue } from "@/lib/convex/clientRef";
import {
  MAX_DASHBOARD_NAME,
  MAX_DASHBOARD_VIEWS,
  dashboardNameProblem,
} from "../../../convex/model/dashboard/layout";
import { commandRefs, dashboardRefs } from "./dashboardApi";
import {
  queryFilters,
  readPeriod,
  serializeDashboardState,
  type DashboardLinkState,
  type StorageFormat,
} from "./dashboardState";
import { useCommand } from "./useCommand";
import { useFocusAfter } from "./useFocusAfter";

type View = RefValue<typeof dashboardRefs.views>["views"][number];
type Selection = Omit<DashboardLinkState, "tab">;
type FocusTarget = () => HTMLElement | null | undefined;
/** What any view command answered (`useCommand`). */
type Outcome =
  | { readonly status: "saved" | "denied" | "failed" }
  | { readonly status: "refused"; readonly code: string };

/** A view's filters and period as the page link holds them. */
export const viewSelection = (view: View): Selection => ({
  customerIds: view.filters.customerIds ?? [],
  buildingIds: view.filters.buildingIds ?? [],
  storageFormats: (view.filters.storageFormats ?? []) as StorageFormat[],
  lateOnly: view.filters.lateOnly === true,
  period: readPeriod(view.period),
});

const sameSelection = (left: Selection, right: Selection) =>
  serializeDashboardState({ ...left, tab: null }) ===
  serializeDashboardState({ ...right, tab: null });

/**
 * Saved views: one tap puts back a named set of filters and period. Your own
 * views are yours; shared views show to the whole warehouse and need
 * Configure to save or remove.
 */
export function SavedViews({
  warehouseId,
  current,
  canConfigure,
  apply,
}: {
  readonly warehouseId: string;
  readonly current: Selection;
  readonly canConfigure: boolean;
  readonly apply: (selection: Selection) => void;
}) {
  const t = useTranslations("InventoryDashboard.views");
  const outcome = useQuery(dashboardRefs.views, { warehouseId });
  const [saveOpen, setSaveOpen] = useState(false);
  const [manageOpen, setManageOpen] = useState(false);
  const group = useRef<HTMLDivElement>(null);
  if (outcome === undefined || !outcome.ok) return null;
  const views = outcome.value.views;
  const matched = views.find((view) =>
    sameSelection(viewSelection(view), current),
  );
  const manageable = views.filter((view) =>
    view.shared ? canConfigure : view.mine,
  );
  /**
   * A sheet whose trigger went away while it was open (the saved view now
   * matches, or no view is left to manage) hands focus to the views instead.
   */
  const closeFocus = (event: Event, showTrigger: boolean) => {
    if (showTrigger) return;
    event.preventDefault();
    (
      group.current?.querySelector<HTMLElement>(
        'button[aria-pressed="true"]',
      ) ?? group.current?.querySelector<HTMLElement>("button")
    )?.focus();
  };
  // Both sheets stay mounted while open: a save or delete that hides their
  // trigger must not take the sheet (and its history entry) with it.
  return (
    <div
      ref={group}
      role="group"
      aria-label={t("label")}
      className="flex flex-wrap items-center gap-1.5"
    >
      <span className="text-xs font-bold tracking-wide text-muted uppercase">
        {t("label")}
      </span>
      {views.map((view) => (
        <button
          key={view.id}
          type="button"
          aria-pressed={view === matched}
          onClick={() => apply(viewSelection(view))}
          className={cn(
            "inline-flex min-h-9 max-w-full items-center gap-1.5 rounded-full border px-3 py-1 text-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
            view === matched
              ? "border-accent bg-accent text-accent-contrast"
              : "border-border bg-surface text-text hover:bg-raised",
          )}
        >
          {view.shared ? (
            <Users aria-hidden className="size-3.5 shrink-0" />
          ) : (
            <Bookmark aria-hidden className="size-3.5 shrink-0" />
          )}
          <span className="truncate">{view.name}</span>
          {view.shared ? (
            <span className="sr-only">{`, ${t("sharedTag")}`}</span>
          ) : null}
        </button>
      ))}
      <SaveViewSheet
        open={saveOpen}
        onOpenChange={setSaveOpen}
        showTrigger={matched === undefined}
        onCloseAutoFocus={(event) => closeFocus(event, matched === undefined)}
        warehouseId={warehouseId}
        current={current}
        canConfigure={canConfigure}
      />
      <ManageViewsSheet
        open={manageOpen}
        onOpenChange={setManageOpen}
        showTrigger={manageable.length > 0}
        onCloseAutoFocus={(event) => closeFocus(event, manageable.length > 0)}
        warehouseId={warehouseId}
        views={manageable}
        current={current}
      />
    </div>
  );
}

const viewInput = (current: Selection) => ({
  filters: queryFilters(current),
  ...(current.period ? { period: current.period } : {}),
});

function useRefusalText() {
  const t = useTranslations("InventoryDashboard.views");
  return (status: string, code?: string) =>
    status === "failed"
      ? t("failed")
      : status === "denied" || code === "CONFIGURE_REQUIRED"
        ? t("denied")
        : code === "TOO_MANY_VIEWS"
          ? t("tooMany", { count: MAX_DASHBOARD_VIEWS })
          : code === "VERSION_STALE" || code === "VIEW_NOT_FOUND"
            ? t("stale")
            : code === "NAME_REQUIRED" || code === "NAME_TOO_LONG"
              ? t(code, { max: MAX_DASHBOARD_NAME })
              : t("failed");
}

function SaveViewSheet({
  open,
  onOpenChange,
  showTrigger,
  onCloseAutoFocus,
  warehouseId,
  current,
  canConfigure,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly showTrigger: boolean;
  readonly onCloseAutoFocus: (event: Event) => void;
  readonly warehouseId: string;
  readonly current: Selection;
  readonly canConfigure: boolean;
}) {
  const t = useTranslations("InventoryDashboard.views");
  const completion = useRef<SheetCompletionHandle | null>(null);
  const save = useCommand(commandRefs.saveView);
  const refusal = useRefusalText();
  const [name, setName] = useState("");
  const [shared, setShared] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const nameId = useId();
  const nameInput = useRef<HTMLInputElement>(null);
  const focusAfter = useFocusAfter();
  async function submit() {
    const problem = dashboardNameProblem(name);
    if (problem !== null) {
      setError(t(problem, { max: MAX_DASHBOARD_NAME }));
      return;
    }
    const result = await save.run({
      warehouseId,
      expectedVersion: 0,
      name,
      shared,
      ...viewInput(current),
    });
    if (result.status === "saved") {
      setName("");
      setShared(false);
      setError(null);
      completion.current?.complete(() => onOpenChange(false));
    } else {
      // Saving turned the buttons off; the name is what to fix or retry.
      focusAfter(() => nameInput.current);
      setError(
        refusal(
          result.status,
          result.status === "refused" ? result.code : undefined,
        ),
      );
    }
  }
  return (
    <Sheet open={open} onOpenChange={onOpenChange} completionRef={completion}>
      {showTrigger ? (
        <SheetTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="rounded-full"
          >
            <Plus aria-hidden />
            {t("save")}
          </Button>
        </SheetTrigger>
      ) : null}
      <SheetContent
        className="max-w-md gap-0 data-[side=right]:w-full"
        closeLabel={t("closeSave")}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <SheetHeader className="shrink-0 border-b border-border pr-14">
          <SheetTitle>{t("saveTitle")}</SheetTitle>
          <SheetDescription>{t("saveDescription")}</SheetDescription>
        </SheetHeader>
        <form
          className="flex min-h-0 flex-1 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
            <div className="space-y-1">
              <label htmlFor={nameId} className="text-sm font-semibold">
                {t("name")}
              </label>
              <Input
                ref={nameInput}
                id={nameId}
                value={name}
                placeholder={t("namePlaceholder")}
                aria-invalid={error !== null || undefined}
                onChange={(event) => {
                  setName(event.target.value);
                  setError(null);
                }}
              />
            </div>
            {canConfigure ? (
              <CheckboxField
                label={t("share")}
                description={t("shareHint")}
                checked={shared}
                onChange={(event) => setShared(event.target.checked)}
              />
            ) : null}
            {error ? (
              <p role="alert" className="text-sm text-danger">
                {error}
              </p>
            ) : null}
          </div>
          <div className="flex shrink-0 justify-end gap-2 border-t border-border p-4">
            <SheetClose asChild>
              <Button type="button" variant="outline" disabled={save.pending}>
                {t("cancel")}
              </Button>
            </SheetClose>
            <Button
              type="submit"
              disabled={save.pending}
              aria-busy={save.pending || undefined}
            >
              {save.pending ? t("saving") : t("saveSubmit")}
            </Button>
          </div>
        </form>
      </SheetContent>
    </Sheet>
  );
}

function ManageViewsSheet({
  open,
  onOpenChange,
  showTrigger,
  onCloseAutoFocus,
  warehouseId,
  views,
  current,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly showTrigger: boolean;
  readonly onCloseAutoFocus: (event: Event) => void;
  readonly warehouseId: string;
  readonly views: readonly View[];
  readonly current: Selection;
}) {
  const t = useTranslations("InventoryDashboard.views");
  const completion = useRef<SheetCompletionHandle | null>(null);
  const remove = useCommand(commandRefs.removeView);
  const update = useCommand(commandRefs.saveView);
  const refusal = useRefusalText();
  const [message, setMessage] = useState<string | null>(null);
  const busy = remove.pending || update.pending;
  const content = useRef<HTMLDivElement>(null);
  const focusAfter = useFocusAfter();
  /** A row's button by view ID; Done when the row is gone. */
  const control = (viewId: string | undefined, action: "update" | "delete") =>
    (viewId === undefined
      ? null
      : content.current?.querySelector<HTMLElement>(
          `[data-view-id="${viewId}"] [data-action="${action}"]`,
        )) ??
    content.current?.querySelector<HTMLElement>('[data-action="done"]');
  const answered = (result: Outcome, focus: FocusTarget) => {
    // The action turned every button off while it ran: put focus back.
    focusAfter(focus);
    setMessage(
      result.status === "saved"
        ? null
        : refusal(
            result.status,
            result.status === "refused" ? result.code : undefined,
          ),
    );
  };
  return (
    <Sheet open={open} onOpenChange={onOpenChange} completionRef={completion}>
      {showTrigger ? (
        <SheetTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="rounded-full"
          >
            {t("manage")}
          </Button>
        </SheetTrigger>
      ) : null}
      <SheetContent
        ref={content}
        className="max-w-md gap-0 data-[side=right]:w-full"
        closeLabel={t("closeManage")}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <SheetHeader className="shrink-0 border-b border-border pr-14">
          <SheetTitle>{t("manageTitle")}</SheetTitle>
          <SheetDescription>{t("manageDescription")}</SheetDescription>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          {message ? (
            <p role="alert" className="mb-3 text-sm text-danger">
              {message}
            </p>
          ) : null}
          {views.length === 0 ? (
            <p className="text-sm text-muted">{t("noneLeft")}</p>
          ) : null}
          <ul className="divide-y divide-border">
            {views.map((view, index) => (
              <li
                key={view.id}
                className="space-y-2 py-3"
                data-view-id={view.id}
              >
                <p className="text-sm font-semibold">
                  {view.name}
                  {view.shared ? (
                    <span className="font-normal text-muted">
                      {" "}
                      · {t("sharedTag")}
                    </span>
                  ) : null}
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    data-action="update"
                    aria-label={t("updateNamed", { name: view.name })}
                    onClick={async () => {
                      const result = await update.run({
                        warehouseId,
                        viewId: view.id,
                        expectedVersion: view.version,
                        name: view.name,
                        shared: view.shared,
                        ...viewInput(current),
                      });
                      answered(result, () => control(view.id, "update"));
                    }}
                  >
                    {t("update")}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="destructive"
                    disabled={busy}
                    data-action="delete"
                    aria-label={t("deleteNamed", { name: view.name })}
                    onClick={async () => {
                      const result = await remove.run({
                        warehouseId,
                        viewId: view.id,
                        expectedVersion: view.version,
                      });
                      // Kept: its own Delete; gone: the next view's, or Done.
                      const next =
                        result.status === "saved"
                          ? views[index + 1]?.id
                          : view.id;
                      answered(result, () => control(next, "delete"));
                    }}
                  >
                    {t("delete")}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </div>
        <div className="flex shrink-0 justify-end border-t border-border p-4">
          <SheetClose asChild>
            <Button type="button" disabled={busy} data-action="done">
              {t("done")}
            </Button>
          </SheetClose>
        </div>
      </SheetContent>
    </Sheet>
  );
}
