"use client";

import { useQuery } from "convex/react";
import { Bookmark, Plus, Users } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { CheckboxField } from "@/components/ui/CheckboxControl";
import { IconButton } from "@/components/ui/IconButton";
import { Input } from "@/components/ui/input";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
  useSheetHandoff,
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
import { toolbarIcon } from "./FilterBar";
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
const viewSelection = (view: View): Selection => ({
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
 * Saved views behind a bookmark icon: one tap in its sheet puts back a named
 * set of filters and period. Your own views are yours; shared views show to
 * the whole warehouse and need Configure to save or remove. Save and Manage
 * open from the sheet once it has given back its history entry.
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
  const [listOpen, setListOpen] = useState(false);
  const [saveOpen, setSaveOpen] = useState(false);
  const [manageOpen, setManageOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<SheetCompletionHandle | null>(null);
  const { handOff, closeFocus } = useSheetHandoff(list, () =>
    setListOpen(false),
  );
  if (outcome === undefined || !outcome.ok) return null;
  const views = outcome.value.views;
  const matched = views.find((view) =>
    sameSelection(viewSelection(view), current),
  );
  const manageable = views.filter((view) =>
    view.shared ? canConfigure : view.mine,
  );
  // Save and Manage have no trigger of their own: closing hands focus back.
  const focusTrigger = (event: Event) => {
    event.preventDefault();
    trigger.current?.focus();
  };
  return (
    <>
      <Sheet open={listOpen} onOpenChange={setListOpen} completionRef={list}>
        <SheetTrigger asChild>
          <IconButton
            ref={trigger}
            label={
              matched ? t("openMatched", { name: matched.name }) : t("open")
            }
            className={toolbarIcon}
          >
            <Bookmark
              aria-hidden
              className={matched ? "fill-current text-link" : undefined}
            />
          </IconButton>
        </SheetTrigger>
        <SheetContent
          className="max-w-md gap-0 data-[side=right]:w-full"
          closeLabel={t("close")}
          onCloseAutoFocus={(event) => {
            closeFocus(event);
          }}
        >
          <SheetHeader className="shrink-0 border-b border-border pr-14">
            <SheetTitle>{t("title")}</SheetTitle>
            <SheetDescription>{t("description")}</SheetDescription>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-y-auto p-4">
            {views.length === 0 ? (
              <p className="text-sm text-muted">{t("none")}</p>
            ) : (
              <div
                role="group"
                aria-label={t("label")}
                className="flex flex-wrap gap-1.5"
              >
                {views.map((view) => (
                  <button
                    key={view.id}
                    type="button"
                    aria-pressed={view === matched}
                    onClick={() =>
                      list.current?.complete(() => apply(viewSelection(view)))
                    }
                    className={cn(
                      "inline-flex min-h-touch max-w-full items-center gap-1.5 rounded-full border px-3 py-1 text-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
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
              </div>
            )}
          </div>
          <div className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-border p-4">
            {manageable.length > 0 ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => handOff(() => setManageOpen(true))}
              >
                {t("manage")}
              </Button>
            ) : null}
            {matched === undefined ? (
              <Button
                type="button"
                onClick={() => handOff(() => setSaveOpen(true))}
              >
                <Plus aria-hidden />
                {t("save")}
              </Button>
            ) : null}
          </div>
        </SheetContent>
      </Sheet>
      <SaveViewSheet
        open={saveOpen}
        onOpenChange={setSaveOpen}
        onCloseAutoFocus={focusTrigger}
        warehouseId={warehouseId}
        current={current}
        canConfigure={canConfigure}
      />
      <ManageViewsSheet
        open={manageOpen}
        onOpenChange={setManageOpen}
        onCloseAutoFocus={focusTrigger}
        warehouseId={warehouseId}
        views={manageable}
        current={current}
      />
    </>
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
  onCloseAutoFocus,
  warehouseId,
  current,
  canConfigure,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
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
  onCloseAutoFocus,
  warehouseId,
  views,
  current,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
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
