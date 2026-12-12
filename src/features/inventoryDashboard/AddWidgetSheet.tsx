"use client";

import { Check, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useRef, type ReactNode } from "react";
import { IconButton } from "@/components/ui/IconButton";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
  type SheetCompletionHandle,
} from "@/components/ui/sheet";
import { MAX_TAB_WIDGETS } from "../../../convex/model/dashboard/layout";
import { toolbarIcon } from "./FilterBar";
import { canAddWidget, type LayoutTab } from "./layout";
import { WIDGETS, type WidgetGroup, type WidgetKey } from "./widgets/registry";

const GROUPS: readonly WidgetGroup[] = [
  "alerts",
  "delivery",
  "stock",
  "space",
  "stats",
];

/**
 * Every widget the dashboard Read shows, by group, named as its card is: any
 * widget can go on any tab, once per tab. Adding one closes the sheet.
 */
export function AddWidgetSheet({
  open,
  onOpenChange,
  tab,
  tabName,
  widgetTitle,
  onAdd,
  trigger,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly tab: LayoutTab;
  readonly tabName: string;
  /** The name each card shows. */
  readonly widgetTitle: (key: WidgetKey) => string;
  readonly onAdd: (key: WidgetKey) => void;
  readonly trigger: ReactNode;
}) {
  const t = useTranslations("InventoryDashboard.customize");
  const tw = useTranslations("InventoryDashboard.widgets");
  const tg = useTranslations("InventoryDashboard.groups");
  const completion = useRef<SheetCompletionHandle | null>(null);
  const headingId = useId();
  const full = tab.widgets.length >= MAX_TAB_WIDGETS;
  const keys = Object.keys(WIDGETS) as WidgetKey[];
  return (
    <Sheet open={open} onOpenChange={onOpenChange} completionRef={completion}>
      <SheetTrigger asChild>{trigger}</SheetTrigger>
      <SheetContent
        className="max-w-md gap-0 data-[side=right]:w-full"
        closeLabel={t("closeAdd")}
      >
        <SheetHeader className="shrink-0 border-b border-border pr-14">
          <SheetTitle>{t("addTitle", { tab: tabName })}</SheetTitle>
          <SheetDescription>
            {full
              ? t("tabFull", { count: MAX_TAB_WIDGETS })
              : t("addDescription")}
          </SheetDescription>
        </SheetHeader>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
          {GROUPS.map((group) => {
            const members = keys.filter((key) => WIDGETS[key].group === group);
            return members.length === 0 ? null : (
              <section
                key={group}
                aria-labelledby={`${headingId}-${group}`}
                className="space-y-1"
              >
                <h3
                  id={`${headingId}-${group}`}
                  className="text-xs font-bold tracking-wide text-muted uppercase"
                >
                  {tg(group)}
                </h3>
                <ul className="divide-y divide-border">
                  {members.map((key) => {
                    const onTab = tab.widgets.some((w) => w.key === key);
                    const title = widgetTitle(key);
                    return (
                      <li
                        key={key}
                        className="flex min-h-12 items-center justify-between gap-3 py-1"
                      >
                        <span className="min-w-0">
                          <span className="block truncate text-sm font-medium text-text">
                            {title}
                          </span>
                          <span className="line-clamp-1 text-xs text-muted">
                            {tw(`${key}.description`)}
                          </span>
                        </span>
                        <IconButton
                          label={
                            onTab
                              ? t("onTab", { widget: title })
                              : t("add", { widget: title })
                          }
                          variant={onTab ? "ghost" : "outline"}
                          className={toolbarIcon}
                          disabled={!canAddWidget(tab, key)}
                          onClick={() =>
                            completion.current?.complete(() => onAdd(key))
                          }
                        >
                          {onTab ? <Check aria-hidden /> : <Plus aria-hidden />}
                        </IconButton>
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })}
        </div>
      </SheetContent>
    </Sheet>
  );
}
