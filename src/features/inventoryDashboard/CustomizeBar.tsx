"use client";

import { Check, RotateCcw, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { IconButton } from "@/components/ui/IconButton";
import { cn } from "@/lib/utils";
import { toolbarIcon } from "./FilterBar";
import type { LayoutTab } from "./layout";
import { TabsSheet } from "./TabsSheet";
import type { useLayoutEditor } from "./useLayoutEditor";

/**
 * Customize mode's one row, kept at the top while the page scrolls: ✕
 * cancel, ↺ reset, ▦ tabs and ✓. ✓ is Save while something is unsaved (a
 * red dot shows it) and Done otherwise.
 */
export function CustomizeBar({
  editor,
  tabName,
  onTabChange,
}: {
  readonly editor: ReturnType<typeof useLayoutEditor>;
  readonly tabName: (tab: LayoutTab) => string;
  /** A tab was added or the shown one hidden: show this one. */
  readonly onTabChange: (tabId: string) => void;
}) {
  const t = useTranslations("InventoryDashboard.customize");
  const [tabsOpen, setTabsOpen] = useState(false);
  const own = editor.target === "own";
  return (
    // Flush under the app header: the page scroller has 12 px (16 px from
    // sm) of padding. On a short screen the whole shell scrolls instead.
    <div className="sticky -top-3 z-10 flex h-14 items-center gap-2 border-b border-border bg-canvas sm:-top-4 [@media(max-height:30rem)]:top-0">
      <IconButton
        label={t("cancel")}
        className={toolbarIcon}
        disabled={editor.pending}
        onClick={editor.cancel}
      >
        <X aria-hidden />
      </IconButton>
      <div className="min-w-0 flex-1">
        <h2
          // Where focus lands on entering customize mode or loading the saved layout.
          data-customize-start
          tabIndex={-1}
          className="truncate rounded-sm text-base font-semibold text-text focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          {t("title")}
        </h2>
        {editor.followsDefault ? (
          <p className="truncate text-xs text-muted">
            {t(own ? "followsDefault" : "followsRegistry")}
          </p>
        ) : null}
      </div>
      <IconButton
        label={t(own ? "reset" : "resetDefault")}
        variant="ghost"
        className={toolbarIcon}
        disabled={editor.pending}
        onClick={editor.reset}
      >
        <RotateCcw aria-hidden />
      </IconButton>
      <TabsSheet
        open={tabsOpen}
        onOpenChange={setTabsOpen}
        tabs={editor.tabs}
        tabName={tabName}
        change={editor.change}
        onTabChange={onTabChange}
        disabled={editor.pending}
      />
      <IconButton
        label={t(editor.pending ? "saving" : editor.dirty ? "save" : "done")}
        className={cn(toolbarIcon, "text-link")}
        pending={editor.pending}
        keepFocusWhilePending
        onClick={() => void editor.done()}
      >
        <Check aria-hidden />
        {editor.dirty ? (
          <span
            aria-hidden
            data-unsaved
            className="absolute -top-1 -right-1 size-3 rounded-full border-2 border-canvas bg-danger"
          />
        ) : null}
      </IconButton>
    </div>
  );
}
