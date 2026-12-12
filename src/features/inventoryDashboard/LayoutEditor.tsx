"use client";

import {
  ArrowDown,
  ArrowUp,
  GripVertical,
  MoveHorizontal,
  Plus,
  X,
} from "lucide-react";
import { Reorder, useDragControls } from "motion/react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/IconButton";
import { Notice } from "@/components/ui/Notice";
import { cn } from "@/lib/utils";
import { AddWidgetSheet } from "./AddWidgetSheet";
import {
  addWidget,
  moveWidget,
  removeWidget,
  setWidgetOrder,
  toggleWidth,
  type LayoutTab,
} from "./layout";
import { TabsSheet } from "./TabsSheet";
import type { LayoutTarget, useLayoutEditor } from "./useLayoutEditor";
import { WIDGETS, type PlacedWidget, type WidgetKey } from "./widgets/registry";

type Editor = ReturnType<typeof useLayoutEditor>;

/**
 * Customize mode for one tab: drag a card by its ⠿ handle (or use ↑/↓),
 * switch half/full width, hide it, add widgets and manage tabs. Nothing is
 * saved until Save.
 */
export function LayoutEditor({
  editor,
  tab,
  tabName,
  canConfigure,
  onTabChange,
}: {
  readonly editor: Editor;
  readonly tab: LayoutTab;
  readonly tabName: (tab: LayoutTab) => string;
  readonly canConfigure: boolean;
  /** A tab was added or the shown one hidden: show this one. */
  readonly onTabChange: (tabId: string) => void;
}) {
  const t = useTranslations("InventoryDashboard.customize");
  const [addOpen, setAddOpen] = useState(false);
  const [tabsOpen, setTabsOpen] = useState(false);
  const name = tabName(tab);
  const keys = tab.widgets.map((widget) => widget.key);
  return (
    <div className="space-y-3" data-testid="layout-editor">
      {canConfigure ? (
        <TargetSwitch
          target={editor.target}
          disabled={editor.dirty || editor.pending}
          onChange={editor.setTarget}
        />
      ) : null}
      <p className="rounded-xl bg-accent-surface px-3 py-2 text-xs text-text">
        {t(editor.target === "own" ? "banner" : "bannerDefault", { tab: name })}
        {editor.followsDefault
          ? ` ${t(editor.target === "own" ? "followsDefault" : "followsRegistry")}`
          : ""}
      </p>
      <SaveProblemNotice editor={editor} />
      {tab.widgets.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border p-4 text-center text-sm text-muted">
          {t("emptyTab")}
        </p>
      ) : (
        <Reorder.Group
          as="div"
          axis="xy"
          values={keys}
          onReorder={(order: WidgetKey[]) =>
            editor.change((tabs) => setWidgetOrder(tabs, tab.id, order))
          }
          className="grid grid-cols-2 gap-3 lg:grid-cols-4"
          aria-label={t("widgetsOf", { tab: name })}
          role="list"
        >
          {tab.widgets.map((widget, index) => (
            <EditCard
              key={widget.key}
              widget={widget}
              first={index === 0}
              last={index === tab.widgets.length - 1}
              disabled={editor.pending}
              onMove={(by) =>
                editor.change((tabs) =>
                  moveWidget(tabs, tab.id, widget.key, by),
                )
              }
              onWidth={() =>
                editor.change((tabs) => toggleWidth(tabs, tab.id, widget.key))
              }
              onRemove={() =>
                editor.change((tabs) => removeWidget(tabs, tab.id, widget.key))
              }
            />
          ))}
        </Reorder.Group>
      )}
      <AddWidgetSheet
        open={addOpen}
        onOpenChange={setAddOpen}
        tab={tab}
        tabName={name}
        onAdd={(key) => editor.change((tabs) => addWidget(tabs, tab.id, key))}
        trigger={
          <Button
            type="button"
            variant="outline"
            className="w-full border-dashed"
            disabled={editor.pending}
          >
            <Plus aria-hidden />
            {t("addWidget")}
          </Button>
        }
      />
      <div className="sticky bottom-0 flex flex-wrap items-center gap-2 border-t border-border bg-background py-3">
        <TabsSheet
          open={tabsOpen}
          onOpenChange={setTabsOpen}
          tabs={editor.tabs}
          tabName={tabName}
          change={editor.change}
          onTabChange={onTabChange}
          disabled={editor.pending}
        />
        <Button
          type="button"
          variant="ghost"
          disabled={editor.pending}
          onClick={editor.reset}
        >
          {t(editor.target === "own" ? "reset" : "resetDefault")}
        </Button>
        <span className="ml-auto flex gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={editor.pending}
            onClick={editor.cancel}
          >
            {t("cancel")}
          </Button>
          <Button
            type="button"
            disabled={editor.pending}
            aria-busy={editor.pending || undefined}
            onClick={() => void editor.done()}
          >
            {editor.pending ? t("saving") : t(editor.dirty ? "save" : "done")}
          </Button>
        </span>
      </div>
    </div>
  );
}

function TargetSwitch({
  target,
  disabled,
  onChange,
}: {
  readonly target: LayoutTarget;
  readonly disabled: boolean;
  readonly onChange: (target: LayoutTarget) => void;
}) {
  const t = useTranslations("InventoryDashboard.customize");
  return (
    <div className="space-y-1">
      <div
        role="group"
        aria-label={t("target")}
        className="flex gap-0.5 rounded-xl bg-raised p-1"
      >
        {(["own", "default"] as const).map((value) => (
          <button
            key={value}
            type="button"
            aria-pressed={target === value}
            disabled={disabled && target !== value}
            onClick={() => onChange(value)}
            className={cn(
              "min-h-9 flex-1 rounded-lg px-3 text-sm font-semibold focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-50",
              target === value
                ? "bg-surface text-text shadow-sm"
                : "text-muted hover:text-text",
            )}
          >
            {t(value === "own" ? "targetOwn" : "targetDefault")}
          </button>
        ))}
      </div>
      {disabled ? (
        <p className="text-xs text-muted">{t("targetLocked")}</p>
      ) : null}
    </div>
  );
}

function SaveProblemNotice({ editor }: { readonly editor: Editor }) {
  const t = useTranslations("InventoryDashboard.customize");
  const problem = editor.problem;
  if (problem === null) return null;
  if (problem.kind === "stale")
    return (
      <Notice
        tone="warning"
        role="alert"
        title={t("staleTitle")}
        body={t(editor.target === "own" ? "staleBody" : "staleBodyDefault")}
        action={
          <span className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" onClick={editor.loadSaved}>
              {t("loadSaved")}
            </Button>
            <Button
              type="button"
              disabled={editor.pending}
              onClick={() => void editor.saveOver(problem.currentVersion)}
            >
              {t("saveOver")}
            </Button>
          </span>
        }
      />
    );
  return (
    <Notice
      tone="danger"
      role="alert"
      title={t(
        problem.kind === "invalid"
          ? "invalid"
          : problem.kind === "denied"
            ? "denied"
            : "failed",
      )}
    />
  );
}

function EditCard({
  widget,
  first,
  last,
  disabled,
  onMove,
  onWidth,
  onRemove,
}: {
  readonly widget: PlacedWidget;
  readonly first: boolean;
  readonly last: boolean;
  readonly disabled: boolean;
  readonly onMove: (by: -1 | 1) => void;
  readonly onWidth: () => void;
  readonly onRemove: () => void;
}) {
  const t = useTranslations("InventoryDashboard.customize");
  const tw = useTranslations("InventoryDashboard.widgets");
  const controls = useDragControls();
  const title = tw(`${widget.key}.title`);
  const sizes = WIDGETS[widget.key].sizes;
  return (
    <Reorder.Item
      as="div"
      value={widget.key}
      dragListener={false}
      dragControls={controls}
      role="listitem"
      aria-label={title}
      data-widget-key={widget.key}
      className={cn(
        "min-w-0 rounded-xl border border-dashed border-accent bg-surface p-2",
        widget.size === "full" ? "col-span-2" : "col-span-1",
      )}
    >
      <div className="flex flex-wrap items-center gap-1">
        <button
          type="button"
          aria-label={t("drag", { widget: title })}
          disabled={disabled}
          onPointerDown={(event) => {
            if (!disabled) controls.start(event);
          }}
          className="grid min-h-touch min-w-touch cursor-grab touch-none place-items-center rounded-md text-muted hover:bg-raised focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none active:cursor-grabbing"
        >
          <GripVertical aria-hidden className="size-4" />
        </button>
        <IconButton
          label={t("moveUp", { widget: title })}
          variant="ghost"
          disabled={disabled || first}
          onClick={() => onMove(-1)}
        >
          <ArrowUp aria-hidden />
        </IconButton>
        <IconButton
          label={t("moveDown", { widget: title })}
          variant="ghost"
          disabled={disabled || last}
          onClick={() => onMove(1)}
        >
          <ArrowDown aria-hidden />
        </IconButton>
        {sizes.length > 1 ? (
          <IconButton
            label={t(widget.size === "half" ? "makeFull" : "makeHalf", {
              widget: title,
            })}
            variant="ghost"
            disabled={disabled}
            onClick={onWidth}
          >
            <MoveHorizontal aria-hidden />
          </IconButton>
        ) : null}
        <IconButton
          label={t("hide", { widget: title })}
          variant="ghost"
          className="ml-auto text-danger"
          disabled={disabled}
          onClick={onRemove}
        >
          <X aria-hidden />
        </IconButton>
      </div>
      <p className="mt-1 px-1 text-sm font-semibold text-text">{title}</p>
      <p className="px-1 text-xs text-muted">
        {tw(`${widget.key}.description`)} ·{" "}
        {t(widget.size === "full" ? "sizeFull" : "sizeHalf")}
      </p>
    </Reorder.Item>
  );
}
