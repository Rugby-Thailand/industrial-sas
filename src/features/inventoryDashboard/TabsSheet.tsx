"use client";

import { ArrowDown, ArrowUp, Trash2 } from "lucide-react";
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
  type SheetCompletionHandle,
} from "@/components/ui/sheet";
import {
  MAX_DASHBOARD_NAME,
  MAX_DASHBOARD_TABS,
  dashboardNameProblem,
  isBuiltInDashboardTab,
} from "../../../convex/model/dashboard/layout";
import {
  addTab,
  canAddTab,
  moveTab,
  removeTab,
  renameTab,
  toggleTab,
  type Layout,
  type LayoutTab,
} from "./layout";
import { useFocusAfter } from "./useFocusAfter";

/**
 * Reorder, rename, show or hide the tabs, add your own and remove your own.
 * Changes go into the customize draft at once; Save keeps them.
 */
export function TabsSheet({
  open,
  onOpenChange,
  tabs,
  tabName,
  change,
  onTabChange,
  disabled,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly tabs: Layout;
  readonly tabName: (tab: LayoutTab) => string;
  readonly change: (edit: (tabs: Layout) => Layout) => void;
  readonly onTabChange: (tabId: string) => void;
  readonly disabled: boolean;
}) {
  const t = useTranslations("InventoryDashboard.customize");
  const completion = useRef<SheetCompletionHandle | null>(null);
  const [name, setName] = useState("");
  const [nameError, setNameError] = useState<string | null>(null);
  const newId = useId();
  const list = useRef<HTMLOListElement>(null);
  const newName = useRef<HTMLInputElement>(null);
  const focusAfter = useFocusAfter();
  const control = (tabId: string, action: "up" | "down" | "name") =>
    list.current?.querySelector<HTMLElement>(
      `[data-tab-id="${tabId}"] [data-action="${action}"]`,
    );
  const shown = tabs.filter((tab) => !tab.hidden).length;
  const create = () => {
    const problem = dashboardNameProblem(name);
    if (problem !== null) {
      setNameError(t(problem, { max: MAX_DASHBOARD_NAME }));
      return;
    }
    const added = addTab(tabs, name.trim());
    setName("");
    setNameError(null);
    // After the sheet's own entry is gone: a first change makes the draft
    // dirty, and its guard must not take the sheet's Back for leaving.
    completion.current?.complete(() => {
      change(() => added.layout);
      onTabChange(added.id);
    });
  };
  return (
    <Sheet open={open} onOpenChange={onOpenChange} completionRef={completion}>
      <SheetTrigger asChild>
        <Button type="button" variant="outline" disabled={disabled}>
          {t("tabs")}
        </Button>
      </SheetTrigger>
      <SheetContent
        className="max-w-md gap-0 data-[side=right]:w-full"
        closeLabel={t("closeTabs")}
      >
        <SheetHeader className="shrink-0 border-b border-border pr-14">
          <SheetTitle>{t("tabsTitle")}</SheetTitle>
          <SheetDescription>{t("tabsDescription")}</SheetDescription>
        </SheetHeader>
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4">
          <ol ref={list} className="space-y-3" aria-label={t("tabsTitle")}>
            {tabs.map((tab, index) => {
              const label = tabName(tab);
              const builtIn = isBuiltInDashboardTab(tab.id);
              const problem =
                tab.name === undefined && builtIn
                  ? null
                  : dashboardNameProblem(tab.name ?? "");
              return (
                <li
                  key={tab.id}
                  className="space-y-2 rounded-xl border border-border p-3"
                  data-tab-id={tab.id}
                >
                  <div className="flex items-center gap-1">
                    <span className="min-w-0 flex-1 truncate text-sm font-semibold">
                      {label}
                      {builtIn ? null : (
                        <span className="font-normal text-muted">
                          {" "}
                          · {t("customTab")}
                        </span>
                      )}
                    </span>
                    <IconButton
                      label={t("tabUp", { tab: label })}
                      variant="ghost"
                      data-action="up"
                      disabled={index === 0}
                      onClick={() => {
                        // At the top ↑ turns off: keep focus on ↓.
                        focusAfter(() =>
                          control(tab.id, index === 1 ? "down" : "up"),
                        );
                        change((all) => moveTab(all, tab.id, -1));
                      }}
                    >
                      <ArrowUp aria-hidden />
                    </IconButton>
                    <IconButton
                      label={t("tabDown", { tab: label })}
                      variant="ghost"
                      data-action="down"
                      disabled={index === tabs.length - 1}
                      onClick={() => {
                        focusAfter(() =>
                          control(
                            tab.id,
                            index === tabs.length - 2 ? "up" : "down",
                          ),
                        );
                        change((all) => moveTab(all, tab.id, 1));
                      }}
                    >
                      <ArrowDown aria-hidden />
                    </IconButton>
                    {builtIn ? null : (
                      <IconButton
                        label={t("removeTab", { tab: label })}
                        variant="ghost"
                        className="text-danger"
                        disabled={!tab.hidden && shown === 1}
                        onClick={() => {
                          // Focus moves on to the next tab's name, or to New tab.
                          const next = tabs[index + 1]?.id;
                          focusAfter(() =>
                            next === undefined
                              ? newName.current
                              : control(next, "name"),
                          );
                          change((all) => removeTab(all, tab.id));
                        }}
                      >
                        <Trash2 aria-hidden />
                      </IconButton>
                    )}
                  </div>
                  <label className="block space-y-1">
                    <span className="sr-only">
                      {t("tabName", { tab: label })}
                    </span>
                    <Input
                      data-action="name"
                      value={tab.name ?? ""}
                      maxLength={MAX_DASHBOARD_NAME * 2}
                      placeholder={label}
                      aria-invalid={problem !== null || undefined}
                      onChange={(event) =>
                        change((all) =>
                          renameTab(all, tab.id, event.target.value),
                        )
                      }
                    />
                  </label>
                  {problem !== null ? (
                    <p className="text-xs text-danger">
                      {t(problem, { max: MAX_DASHBOARD_NAME })}
                    </p>
                  ) : null}
                  <CheckboxField
                    label={t("showTab", { tab: label })}
                    checked={!tab.hidden}
                    disabled={!tab.hidden && shown === 1}
                    onChange={() => change((all) => toggleTab(all, tab.id))}
                  />
                </li>
              );
            })}
          </ol>
          <section className="space-y-2" aria-labelledby={newId}>
            <h3
              id={newId}
              className="text-xs font-bold tracking-wide text-muted uppercase"
            >
              {t("newTab")}
            </h3>
            {canAddTab(tabs) ? (
              <form
                className="flex gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  create();
                }}
              >
                <label className="min-w-0 flex-1">
                  <span className="sr-only">{t("newTabName")}</span>
                  <Input
                    ref={newName}
                    value={name}
                    placeholder={t("newTabPlaceholder")}
                    aria-invalid={nameError !== null || undefined}
                    onChange={(event) => {
                      setName(event.target.value);
                      setNameError(null);
                    }}
                  />
                </label>
                <Button type="submit">{t("addTab")}</Button>
              </form>
            ) : (
              <p className="text-sm text-muted">
                {t("tooManyTabs", { count: MAX_DASHBOARD_TABS })}
              </p>
            )}
            {nameError ? (
              <p className="text-xs text-danger" role="alert">
                {nameError}
              </p>
            ) : null}
          </section>
        </div>
        <div className="flex shrink-0 justify-end border-t border-border p-4">
          <SheetClose asChild>
            <Button type="button">{t("tabsDone")}</Button>
          </SheetClose>
        </div>
      </SheetContent>
    </Sheet>
  );
}
