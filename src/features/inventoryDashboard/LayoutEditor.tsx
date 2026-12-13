"use client";

import {
  ArrowDown,
  ArrowUp,
  EyeOff,
  GripVertical,
  MoveHorizontal,
  Plus,
  Users,
} from "lucide-react";
import { Reorder, useDragControls } from "motion/react";
import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import type { DashboardSettingsValues } from "../../../convex/model/dashboard/settings";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/IconButton";
import { Notice } from "@/components/ui/Notice";
import { cn } from "@/lib/utils";
import { AddWidgetSheet } from "./AddWidgetSheet";
import { toolbarIcon } from "./FilterBar";
import {
  addWidget,
  moveWidget,
  removeWidget,
  setWidgetOrder,
  toggleWidth,
  type LayoutTab,
} from "./layout";
import { useFocusAfter } from "./useFocusAfter";
import type { LayoutTarget, useLayoutEditor } from "./useLayoutEditor";
import { usePhone } from "./widgets/parts";
import { WIDGETS, type PlacedWidget, type WidgetKey } from "./widgets/registry";
import { useWidgetTitle } from "./widgets/title";

type Editor = ReturnType<typeof useLayoutEditor>;
type CardAction = "up" | "down" | "hide";

/**
 * Customize mode for one tab, below `CustomizeBar`: one row per card, in
 * page order. Drag a row by its ⠿ handle (or use ↑/↓), switch full width
 * (from `sm` up; a phone has one column), hide it, or add a widget. Nothing
 * is saved until ✓.
 */
export function LayoutEditor({
  editor,
  tab,
  tabName,
  settings,
  canConfigure,
}: {
  readonly editor: Editor;
  readonly tab: LayoutTab;
  readonly tabName: (tab: LayoutTab) => string;
  readonly settings: DashboardSettingsValues;
  readonly canConfigure: boolean;
}) {
  const t = useTranslations("InventoryDashboard.customize");
  const title = useWidgetTitle(settings);
  const widgetTitle = (key: WidgetKey) => title(WIDGETS[key]);
  const [addOpen, setAddOpen] = useState(false);
  const name = tabName(tab);
  const keys = tab.widgets.map((widget) => widget.key);
  const root = useRef<HTMLDivElement>(null);
  const focusAfter = useFocusAfter();
  /** A card's control, or Add widget when there is no card. */
  const control = (key: WidgetKey | undefined, action: CardAction) =>
    root.current?.querySelector<HTMLElement>(
      key === undefined
        ? '[data-action="add-widget"]'
        : `[data-widget-key="${key}"] [data-action="${action}"]`,
    );
  const locked = editor.dirty || editor.pending;
  return (
    <div ref={root} className="space-y-3" data-testid="layout-editor">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        {canConfigure ? (
          <TargetSwitch
            target={editor.target}
            disabled={locked}
            onChange={editor.setTarget}
          />
        ) : null}
        <p className="ml-auto flex items-center gap-1 text-xs text-muted">
          {canConfigure && locked ? (
            t("targetLocked")
          ) : (
            <>
              <GripVertical aria-hidden className="size-3.5" />
              {t("hint")}
            </>
          )}
        </p>
      </div>
      {editor.target === "default" ? (
        // Saving the warehouse default changes other people's dashboards.
        <p className="flex items-center gap-1.5 text-xs font-medium text-text">
          <Users aria-hidden className="size-3.5 shrink-0 text-warning" />
          {t("defaultNote")}
        </p>
      ) : null}
      <SaveProblemNotice
        editor={editor}
        onLoadSaved={() => {
          // The notice and its button go away: focus the editor's start.
          focusAfter(() =>
            document.querySelector<HTMLElement>("[data-customize-start]"),
          );
          editor.loadSaved();
        }}
      />
      <div className="rounded-xl border border-border bg-surface">
        {tab.widgets.length === 0 ? (
          <p className="p-4 text-center text-sm text-muted">{t("emptyTab")}</p>
        ) : (
          <Reorder.Group
            as="div"
            axis="y"
            values={keys}
            onReorder={(order: WidgetKey[]) =>
              editor.change((tabs) => setWidgetOrder(tabs, tab.id, order))
            }
            className="divide-y divide-border"
            aria-label={t("widgetsOf", { tab: name })}
            role="list"
          >
            {tab.widgets.map((widget, index) => (
              <EditRow
                key={widget.key}
                widget={widget}
                title={widgetTitle(widget.key)}
                first={index === 0}
                last={index === tab.widgets.length - 1}
                disabled={editor.pending}
                onMove={(by) => {
                  // At the top or bottom this arrow turns off: keep focus on the other.
                  const to = index + by;
                  const edge = to === 0 || to === tab.widgets.length - 1;
                  const towards = by < 0 ? "up" : "down";
                  const away = by < 0 ? "down" : "up";
                  focusAfter(() => control(widget.key, edge ? away : towards));
                  editor.change((tabs) =>
                    moveWidget(tabs, tab.id, widget.key, by),
                  );
                }}
                onWidth={() =>
                  editor.change((tabs) => toggleWidth(tabs, tab.id, widget.key))
                }
                onRemove={() => {
                  // Focus moves on to the next card, or to Add widget.
                  const next = tab.widgets[index + 1]?.key;
                  focusAfter(() => control(next, "hide"));
                  editor.change((tabs) =>
                    removeWidget(tabs, tab.id, widget.key),
                  );
                }}
              />
            ))}
          </Reorder.Group>
        )}
        <div className="border-t border-border p-1.5">
          <AddWidgetSheet
            open={addOpen}
            onOpenChange={setAddOpen}
            tab={tab}
            tabName={name}
            widgetTitle={widgetTitle}
            onAdd={(key) =>
              editor.change((tabs) => addWidget(tabs, tab.id, key))
            }
            trigger={
              <IconButton
                label={t("addWidget")}
                variant="ghost"
                className="relative min-h-10! w-full rounded-lg border border-dashed border-border-strong text-muted after:absolute after:-inset-1"
                disabled={editor.pending}
                data-action="add-widget"
              >
                <Plus aria-hidden />
              </IconButton>
            }
          />
        </div>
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
    <div
      role="group"
      aria-label={t("target")}
      className="inline-flex gap-0.5 rounded-lg bg-raised p-0.5"
    >
      {(["own", "default"] as const).map((value) => (
        <button
          key={value}
          type="button"
          aria-pressed={target === value}
          disabled={disabled && target !== value}
          onClick={() => onChange(value)}
          className={cn(
            // 36 px to see, 48 px tall to tap.
            "relative min-h-9 rounded-md px-3 text-xs font-semibold after:absolute after:inset-x-0 after:-inset-y-1 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-50",
            target === value
              ? "bg-surface text-text shadow-sm"
              : "text-muted hover:text-text",
          )}
        >
          {t(value === "own" ? "targetOwn" : "targetDefault")}
        </button>
      ))}
    </div>
  );
}

function SaveProblemNotice({
  editor,
  onLoadSaved,
}: {
  readonly editor: Editor;
  readonly onLoadSaved: () => void;
}) {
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
            <Button type="button" variant="outline" onClick={onLoadSaved}>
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

function EditRow({
  widget,
  title,
  first,
  last,
  disabled,
  onMove,
  onWidth,
  onRemove,
}: {
  readonly widget: PlacedWidget;
  readonly title: string;
  readonly first: boolean;
  readonly last: boolean;
  readonly disabled: boolean;
  readonly onMove: (by: -1 | 1) => void;
  readonly onWidth: () => void;
  readonly onRemove: () => void;
}) {
  const t = useTranslations("InventoryDashboard.customize");
  const controls = useDragControls();
  const sizes = WIDGETS[widget.key].sizes;
  // A phone shows one column: a width would change nothing there.
  const phone = usePhone();
  return (
    <Reorder.Item
      as="div"
      value={widget.key}
      dragListener={false}
      dragControls={controls}
      role="listitem"
      aria-label={title}
      data-widget-key={widget.key}
      // gap-2 keeps the 48 px tap areas (40 px icons + 4 px each side) apart.
      className="flex min-h-12 items-center gap-2 bg-surface px-1.5 py-1 first:rounded-t-xl"
    >
      <IconButton
        label={t("drag", { widget: title })}
        variant="ghost"
        disabled={disabled}
        onPointerDown={(event) => {
          if (!disabled) controls.start(event);
        }}
        // 32 px wide to see, 48 × 48 to grab.
        className="relative h-10 min-h-10! w-8 min-w-8! cursor-grab touch-none rounded-lg text-muted after:absolute after:-inset-x-2 after:-inset-y-1 active:cursor-grabbing"
      >
        <GripVertical aria-hidden />
      </IconButton>
      <span className="line-clamp-2 min-w-0 flex-1 text-sm font-medium text-text">
        {title}
      </span>
      {phone ? null : (
        <IconButton
          label={t("fullWidth", { widget: title })}
          variant="ghost"
          className={cn(
            toolbarIcon,
            "aria-pressed:border-link aria-pressed:bg-selected! aria-pressed:text-link",
          )}
          // One width only: shown, pressed or not, but fixed.
          aria-pressed={widget.size === "full"}
          disabled={disabled || sizes.length < 2}
          onClick={onWidth}
        >
          <MoveHorizontal aria-hidden />
        </IconButton>
      )}
      <IconButton
        label={t("moveUp", { widget: title })}
        variant="ghost"
        className={toolbarIcon}
        data-action="up"
        disabled={disabled || first}
        onClick={() => onMove(-1)}
      >
        <ArrowUp aria-hidden />
      </IconButton>
      <IconButton
        label={t("moveDown", { widget: title })}
        variant="ghost"
        className={toolbarIcon}
        data-action="down"
        disabled={disabled || last}
        onClick={() => onMove(1)}
      >
        <ArrowDown aria-hidden />
      </IconButton>
      <IconButton
        label={t("hide", { widget: title })}
        variant="ghost"
        className={toolbarIcon}
        data-action="hide"
        disabled={disabled}
        onClick={onRemove}
      >
        <EyeOff aria-hidden />
      </IconButton>
    </Reorder.Item>
  );
}
